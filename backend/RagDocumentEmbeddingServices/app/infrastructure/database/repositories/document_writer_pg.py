from collections.abc import Iterator
from contextlib import contextmanager
from datetime import UTC, datetime

from psycopg.errors import LockNotAvailable
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from app.domain.documents import Document, DocumentNotFoundError, DocumentStatus
from app.infrastructure.database.models import AuditLogModel, DocumentModel
from app.shared.errors import AppError, ConflictError, DocumentRelationConflict


class DocumentWriterPg:
    def __init__(self, session: Session) -> None:
        self._session = session

    def create(
        self,
        filename: str,
        storage_path: str,
        mime_type: str,
        metadata: dict | None = None,
        status: str = "PENDING",
    ) -> Document:
        document = DocumentModel(
            tenant_id=(metadata or {}).get("tenant_id"),
            owner_user_id=(metadata or {}).get("owner_user_id"),
            owner_area_id=(metadata or {}).get("owner_area_id"),
            created_by_user_id=(metadata or {}).get("owner_user_id"),
            filename=filename,
            storage_path=storage_path,
            mime_type=mime_type,
            metadata_=metadata or {},
            status=status,
        )
        try:
            self._session.add(document)
            self._session.flush()
            result = self._to_domain(document)
            self._session.commit()
            return result
        except IntegrityError as exc:
            self._session.rollback()
            if (getattr(exc.orig, "sqlstate", None) == "23503" and
                    getattr(getattr(exc.orig, "diag", None), "constraint_name", None) in {
                        "documents_area_tenant_fk", "documents_owner_area_id_fkey", "documents_tenant_id_fkey"}):
                raise DocumentRelationConflict("La empresa o el área cambió. Recarga la sesión antes de volver a cargar.") from None
            raise

    def find_existing_idempotent(
        self,
        owner_user_id: str | None,
        tenant_id: str | None,
        idempotency_key: str | None = None,
        content_sha256: str | None = None,
    ) -> Document | None:
        if not owner_user_id or (not idempotency_key and not content_sha256):
            return None
        stmt = select(DocumentModel).where(DocumentModel.owner_user_id == owner_user_id)
        if tenant_id is None:
            stmt = stmt.where(DocumentModel.tenant_id.is_(None))
        else:
            stmt = stmt.where(DocumentModel.tenant_id == tenant_id)
        if idempotency_key:
            match = self._session.scalar(
                stmt.where(DocumentModel.metadata_["idempotency_key"].astext == idempotency_key)
                .order_by(DocumentModel.created_at.desc())
                .limit(1)
            )
            if match is not None:
                return self._to_domain(match)
        if content_sha256:
            match = self._session.scalar(
                stmt.where(DocumentModel.metadata_["content_sha256"].astext == content_sha256)
                .order_by(DocumentModel.created_at.desc())
                .limit(1)
            )
            if match is not None:
                return self._to_domain(match)
        return None

    def _to_domain(self, document: DocumentModel) -> Document:
        return Document(
            document_id=str(document.document_id),
            filename=document.filename,
            storage_path=document.storage_path,
            mime_type=document.mime_type,
            status=DocumentStatus(document.status),
            metadata=document.metadata_ or {},
            owner_user_id=document.owner_user_id,
            tenant_id=document.tenant_id,
            extracted_markdown=document.extracted_markdown,
            markdown_edited_manually=bool(document.markdown_edited_manually),
            markdown_updated_at=document.markdown_updated_at,
            processing_error=document.processing_error,
        )

    def update_extracted_markdown(self, document_id: str, markdown: str, *, edited_manually: bool) -> None:
        """Persists clean extracted or manually curated Markdown within the active indexing transaction."""
        now = datetime.now(UTC)
        self._session.execute(
            update(DocumentModel)
            .where(DocumentModel.document_id == document_id)
            .values(
                extracted_markdown=markdown,
                markdown_edited_manually=edited_manually,
                markdown_updated_at=now,
                updated_at=now,
            )
            .execution_options(synchronize_session=False)
        )

    def record_audit_event(
        self,
        *,
        tenant_id: str | None,
        actor_user_id: str | None,
        action: str,
        resource_id: str,
        metadata: dict | None = None,
    ) -> None:
        """Records an immutable audit log entry within the active transaction using least-privilege INSERT."""
        self._session.add(
            AuditLogModel(
                tenant_id=tenant_id,
                actor_user_id=actor_user_id,
                action=action,
                resource_type="document",
                resource_id=resource_id,
                metadata_=metadata or {},
            )
        )
        self._session.flush()

    def update_document_profile(self, document_id: str, profile: dict) -> None:
        """Persists a generated document_profile JSONB without touching metadata or ownership columns."""
        try:
            self._session.execute(
                update(DocumentModel)
                .where(DocumentModel.document_id == document_id)
                .values(document_profile=profile, updated_at=datetime.now(UTC))
            )
            self._session.commit()
        except Exception:
            self._session.rollback()
            raise

    @contextmanager
    def indexing_transaction(self, document_id: str) -> Iterator[None]:
        statement = (
            select(DocumentModel)
            .where(DocumentModel.document_id == document_id)
            .with_for_update(nowait=True, key_share=True)
            .execution_options(populate_existing=True)
        )
        try:
            document = self._session.scalar(statement)
        except OperationalError as exc:
            self._session.rollback()
            if isinstance(exc.orig, LockNotAvailable):
                raise ConflictError("Document is already being modified. Retry later.") from exc
            raise
        if document is None:
            self._session.rollback()
            raise DocumentNotFoundError(f"Document {document_id} was not found.")

        was_processed = document.status == DocumentStatus.PROCESSED.value
        try:
            # Keep the row lock when rolling back a failed chunk replacement.
            with self._session.begin_nested():
                yield
                document.status = DocumentStatus.PROCESSED.value
                document.processed_at = datetime.now(UTC)
                document.processing_error = None
        except DocumentNotFoundError:
            self._session.rollback()
            raise
        except Exception as exc:
            if not was_processed:
                document.status = DocumentStatus.FAILED.value
            document.processing_error = str(exc) if isinstance(exc, AppError) else "Document indexing failed."
            self._session.commit()
            raise
        self._session.commit()
