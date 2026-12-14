from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import UTC, datetime

from psycopg.errors import LockNotAvailable
from sqlalchemy import select, update
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session

from app.domain.documents import Document, DocumentNotFoundError, DocumentStatus
from app.domain.documents.title import normalize_document_title
from app.infrastructure.database.models import AuditLogModel, DocumentModel
from app.shared.errors import AppError, ConflictError, DocumentRelationConflict, ValidationError

VALID_LIFECYCLE_STATUSES = {"DRAFT", "ACTIVE", "SUPERSEDED"}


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
        lifecycle_status: str = "ACTIVE",
        version_group_id: str | None = None,
        version_number: int = 1,
        supersedes_document_id: str | None = None,
        version_note: str | None = None,
    ) -> Document:
        clean_lifecycle = (lifecycle_status or "ACTIVE").strip().upper()
        if clean_lifecycle not in VALID_LIFECYCLE_STATUSES:
            raise ValidationError("Invalid lifecycle_status value.")
        clean_note = version_note.strip()[:500] if isinstance(version_note, str) and version_note.strip() else None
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
            lifecycle_status=clean_lifecycle,
            version_number=max(1, int(version_number or 1)),
            supersedes_document_id=supersedes_document_id,
            version_note=clean_note,
        )
        if version_group_id:
            document.version_group_id = version_group_id
        try:
            self._session.add(document)
            self._session.flush()
            if not version_group_id:
                document.version_group_id = str(document.document_id)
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

    def create_next_version(
        self,
        *,
        base_document_id: str,
        filename: str,
        storage_path: str,
        mime_type: str,
        actor_metadata: dict | None = None,
        version_note: str | None = None,
        actor_user_id: str | None = None,
        authorize: Callable[[Document], bool] | None = None,
    ) -> Document:
        """Creates the next version (max + 1) in DRAFT/PENDING inheriting tenant, area, visibility, and folder metadata."""
        clean_note = version_note.strip()[:500] if isinstance(version_note, str) and version_note.strip() else None
        try:
            base = self._session.get(DocumentModel, base_document_id)
            if base is None or (authorize is not None and not authorize(self._to_domain(base))):
                self._session.rollback()
                raise DocumentNotFoundError(f"Document {base_document_id} was not found.")

            group_id = base.version_group_id or str(base.document_id)
            family = self._session.scalars(
                select(DocumentModel)
                .where(DocumentModel.version_group_id == group_id)
                .order_by(DocumentModel.document_id.asc())
                .with_for_update()
            ).all()
            next_version = max((int(row.version_number or 1) for row in family), default=1) + 1

            base_meta = dict(base.metadata_ or {})
            merged_meta = dict(actor_metadata or {})
            inherited_tenant = base.tenant_id if base.tenant_id is not None else base_meta.get("tenant_id")
            inherited_area = base.owner_area_id if base.owner_area_id is not None else base_meta.get("owner_area_id")
            inherited_owner = base.owner_user_id or base_meta.get("owner_user_id") or merged_meta.get("owner_user_id")
            merged_meta["tenant_id"] = inherited_tenant
            merged_meta["owner_area_id"] = inherited_area
            merged_meta["owner_user_id"] = inherited_owner
            if "owner_groups" in base_meta and base_meta["owner_groups"]:
                merged_meta["owner_groups"] = list(base_meta["owner_groups"])
            if "visibility" in base_meta and base_meta["visibility"]:
                merged_meta["visibility"] = base_meta["visibility"]
            if "folder_id" in base_meta and base_meta["folder_id"] and not merged_meta.get("folder_id"):
                merged_meta["folder_id"] = base_meta["folder_id"]

            new_doc = DocumentModel(
                tenant_id=inherited_tenant,
                owner_user_id=inherited_owner,
                owner_area_id=inherited_area,
                created_by_user_id=actor_user_id or inherited_owner,
                filename=filename,
                storage_path=storage_path,
                mime_type=mime_type,
                metadata_=merged_meta,
                status=DocumentStatus.PENDING.value,
                lifecycle_status="DRAFT",
                version_group_id=group_id,
                version_number=next_version,
                supersedes_document_id=str(base.document_id),
                version_note=clean_note,
            )
            self._session.add(new_doc)
            self._session.flush()
            self.record_audit_event(
                tenant_id=inherited_tenant,
                actor_user_id=actor_user_id,
                action="DOCUMENT_VERSION_CREATED",
                resource_id=str(new_doc.document_id),
                metadata={
                    "filename": filename,
                    "version_group_id": group_id,
                    "version_number": next_version,
                    "supersedes_document_id": str(base.document_id),
                    "version_note": clean_note,
                },
            )
            result = self._to_domain(new_doc)
            self._session.commit()
            return result
        except IntegrityError as exc:
            self._session.rollback()
            if (getattr(exc.orig, "sqlstate", None) == "23503" and
                    getattr(getattr(exc.orig, "diag", None), "constraint_name", None) in {
                        "documents_area_tenant_fk", "documents_owner_area_id_fkey", "documents_tenant_id_fkey"}):
                raise DocumentRelationConflict("La empresa o el área cambió. Recarga la sesión antes de volver a cargar.") from None
            raise
        except Exception:
            self._session.rollback()
            raise

    def promote_version_in_active_transaction(self, document_id: str) -> list[str]:
        """Atomically demotes any active sibling to SUPERSEDED before activating document_id inside the open transaction."""
        now = datetime.now(UTC)
        target = self._session.get(DocumentModel, document_id)
        if target is None:
            raise DocumentNotFoundError(f"Document {document_id} was not found.")
        group_id = target.version_group_id or str(target.document_id)
        family = self._session.scalars(
            select(DocumentModel)
            .where(DocumentModel.version_group_id == group_id)
            .order_by(DocumentModel.document_id.asc())
            .with_for_update()
        ).all()

        superseded_ids: list[str] = []
        for sibling in family:
            if str(sibling.document_id) != str(document_id) and sibling.lifecycle_status == "ACTIVE":
                sibling.lifecycle_status = "SUPERSEDED"
                sibling.updated_at = now
                superseded_ids.append(str(sibling.document_id))
        if superseded_ids:
            # Flush demotions BEFORE promoting target to guarantee zero UniqueViolation on single-active index.
            self._session.flush()

        target.lifecycle_status = "ACTIVE"
        target.updated_at = now
        self._session.flush()
        return superseded_ids

    def update_lifecycle_status(
        self,
        document_id: str,
        lifecycle_status: str,
        *,
        version_note: str | None = None,
        actor_user_id: str | None = None,
        authorize: Callable[[Document], bool] | None = None,
    ) -> tuple[Document, list[str]]:
        """Updates lifecycle_status safely in one transaction, demoting any prior ACTIVE sibling before promoting."""
        target_lifecycle = (lifecycle_status or "").strip().upper()
        if target_lifecycle not in VALID_LIFECYCLE_STATUSES:
            raise ValidationError("Estado de vigencia no válido. Usa DRAFT, ACTIVE o SUPERSEDED.")
        clean_note = version_note.strip()[:500] if isinstance(version_note, str) and version_note.strip() else None

        try:
            target = self._session.get(DocumentModel, document_id)
            if target is None or (authorize is not None and not authorize(self._to_domain(target))):
                self._session.rollback()
                raise DocumentNotFoundError(f"Document {document_id} was not found.")

            if target_lifecycle == "ACTIVE" and target.status != DocumentStatus.PROCESSED.value:
                self._session.rollback()
                raise ValidationError("Solo los documentos procesados correctamente pueden marcarse como Vigentes.")

            group_id = target.version_group_id or str(target.document_id)
            family = self._session.scalars(
                select(DocumentModel)
                .where(DocumentModel.version_group_id == group_id)
                .order_by(DocumentModel.document_id.asc())
                .with_for_update()
            ).all()

            now = datetime.now(UTC)
            previous_lifecycle = target.lifecycle_status or "ACTIVE"
            superseded_ids: list[str] = []

            if target_lifecycle == "ACTIVE":
                for sibling in family:
                    if str(sibling.document_id) != str(document_id) and sibling.lifecycle_status == "ACTIVE":
                        sibling.lifecycle_status = "SUPERSEDED"
                        sibling.updated_at = now
                        superseded_ids.append(str(sibling.document_id))
                if superseded_ids:
                    self._session.flush()

            target.lifecycle_status = target_lifecycle
            if version_note is not None:
                target.version_note = clean_note
            target.updated_at = now
            self._session.flush()

            self.record_audit_event(
                tenant_id=target.tenant_id,
                actor_user_id=actor_user_id,
                action="DOCUMENT_LIFECYCLE_UPDATED",
                resource_id=str(target.document_id),
                metadata={
                    "filename": target.filename,
                    "version_group_id": group_id,
                    "version_number": int(target.version_number or 1),
                    "previous_lifecycle_status": previous_lifecycle,
                    "new_lifecycle_status": target_lifecycle,
                    "superseded_document_ids": superseded_ids,
                    "version_note": target.version_note,
                },
            )
            result = self._to_domain(target)
            self._session.commit()
            return result, superseded_ids
        except Exception:
            self._session.rollback()
            raise

    def update_document_title(
        self,
        document_id: str,
        raw_title: str,
        *,
        actor_user_id: str | None = None,
        authorize: Callable[[Document], bool] | None = None,
    ) -> tuple[Document, str, bool]:
        """Updates document filename safely without altering storage_path; skips audit log on no-op."""
        try:
            target = self._session.scalar(
                select(DocumentModel)
                .where(DocumentModel.document_id == document_id)
                .with_for_update()
            )
            if target is None or (authorize is not None and not authorize(self._to_domain(target))):
                self._session.rollback()
                raise DocumentNotFoundError(f"Document {document_id} was not found.")

            previous_filename = target.filename
            normalized = normalize_document_title(raw_title, previous_filename)
            if normalized == previous_filename:
                result = self._to_domain(target)
                self._session.rollback()
                return result, previous_filename, False

            target.filename = normalized
            target.updated_at = datetime.now(UTC)
            self._session.flush()

            self.record_audit_event(
                tenant_id=target.tenant_id,
                actor_user_id=actor_user_id,
                action="DOCUMENT_RENAMED",
                resource_id=str(target.document_id),
                metadata={
                    "previous_filename": previous_filename,
                    "new_filename": normalized,
                },
            )
            result = self._to_domain(target)
            self._session.commit()
            return result, previous_filename, True
        except Exception:
            self._session.rollback()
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
            lifecycle_status=document.lifecycle_status or "ACTIVE",
            version_group_id=document.version_group_id or str(document.document_id),
            version_number=int(document.version_number or 1),
            supersedes_document_id=document.supersedes_document_id,
            version_note=document.version_note,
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
