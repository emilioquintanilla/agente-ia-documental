from collections.abc import Callable
import logging

from app.application.documents.ports import DocumentReader, DocumentWriter
from app.application.documents.use_cases.extract_document_content import ExtractDocumentContent
from app.application.embeddings.use_cases.create_document_embeddings import CreateDocumentEmbeddings
from app.domain.documents import Document, DocumentNotFoundError
from app.shared.constants import MAX_EXTRACTED_CHARACTERS
from app.shared.errors import ValidationError

logger = logging.getLogger(__name__)


def _sanitize_manual_markdown(raw_markdown: str) -> str:
    cleaned = raw_markdown.replace("\x00", "").replace("\r\n", "\n").replace("\r", "\n").strip()
    if not cleaned:
        raise ValidationError("El contenido Markdown no puede estar vacío.")
    if len(cleaned) > MAX_EXTRACTED_CHARACTERS:
        raise ValidationError("El contenido Markdown excede el límite máximo permitido.")
    return cleaned


class IngestExistingDocument:
    def __init__(
        self,
        document_reader: DocumentReader,
        document_writer: DocumentWriter,
        path_resolver,
        content_extractor: ExtractDocumentContent,
        embedding_creator: CreateDocumentEmbeddings,
        profile_generator=None,
        parser_settings_reader=None,
    ) -> None:
        self._document_reader = document_reader
        self._document_writer = document_writer
        self._path_resolver = path_resolver
        self._content_extractor = content_extractor
        self._embedding_creator = embedding_creator
        self._profile_generator = profile_generator
        self._parser_settings_reader = parser_settings_reader

    def execute(
        self,
        document_id: str,
        authorize: Callable[[Document], bool] | None = None,
        *,
        force_reconvert: bool = False,
        override_markdown: str | None = None,
        actor_user_id: str | None = None,
        promote_to_active: bool = False,
    ) -> int:
        clean_override = _sanitize_manual_markdown(override_markdown) if override_markdown is not None else None
        filename = ""
        created_chunks: list = []
        with self._document_writer.indexing_transaction(document_id):
            document = self._document_reader.get_by_id(document_id)
            if document is None or (authorize is not None and not authorize(document)):
                raise DocumentNotFoundError(f"Document {document_id} was not found.")
            filename = document.filename
            markdown_updater = getattr(self._document_writer, "update_extracted_markdown", None)
            audit_recorder = getattr(self._document_writer, "record_audit_event", None)

            tenant_tier = None
            replaced_manual_edit = False
            if clean_override is not None:
                text = clean_override
                if callable(markdown_updater):
                    markdown_updater(document_id, text, edited_manually=True)
            elif not force_reconvert and document.markdown_edited_manually and (document.extracted_markdown or "").strip():
                # Preserve human-curated Markdown during routine re-indexing unless explicit reprocess is requested.
                text = document.extracted_markdown or ""
            else:
                replaced_manual_edit = bool(document.markdown_edited_manually)
                file_path = self._path_resolver.resolve(document.storage_path)
                tier_reader = getattr(self._parser_settings_reader, "get_tenant_tier", None)
                if callable(tier_reader):
                    tenant_tier = tier_reader(document.tenant_id)
                if tenant_tier is not None:
                    text = self._content_extractor.execute(file_path, document.mime_type, tier=tenant_tier)
                else:
                    text = self._content_extractor.execute(file_path, document.mime_type)
                if callable(markdown_updater):
                    markdown_updater(document_id, text, edited_manually=False)

            metadata = {
                **(document.metadata or {}),
                "filename": document.filename,
                "mime_type": document.mime_type,
                "storage_path": document.storage_path,
            }
            created_chunks = self._embedding_creator.execute(document_id=document_id, text=text, metadata=metadata) or []

            if promote_to_active:
                promoter = getattr(self._document_writer, "promote_version_in_active_transaction", None)
                if callable(promoter):
                    superseded_ids = promoter(document_id)
                    if callable(audit_recorder):
                        audit_recorder(
                            tenant_id=document.tenant_id,
                            actor_user_id=actor_user_id,
                            action="DOCUMENT_LIFECYCLE_UPDATED",
                            resource_id=document_id,
                            metadata={
                                "filename": document.filename,
                                "version_group_id": document.version_group_id or document_id,
                                "version_number": document.version_number,
                                "previous_lifecycle_status": document.lifecycle_status,
                                "new_lifecycle_status": "ACTIVE",
                                "superseded_document_ids": superseded_ids,
                                "version_note": document.version_note,
                            },
                        )

            if callable(audit_recorder):
                if clean_override is not None:
                    audit_recorder(
                        tenant_id=document.tenant_id,
                        actor_user_id=actor_user_id,
                        action="DOCUMENT_MARKDOWN_EDITED",
                        resource_id=document_id,
                        metadata={
                            "filename": document.filename,
                            "character_count": len(text),
                            "chunk_count": len(created_chunks),
                        },
                    )
                elif force_reconvert:
                    audit_recorder(
                        tenant_id=document.tenant_id,
                        actor_user_id=actor_user_id,
                        action="DOCUMENT_REPROCESSED",
                        resource_id=document_id,
                        metadata={
                            "filename": document.filename,
                            "tier": tenant_tier,
                            "replaced_manual_edit": replaced_manual_edit,
                            "chunk_count": len(created_chunks),
                        },
                    )

        # Fail-open profile generation runs AFTER the indexing transaction commits so external LLM I/O
        # never holds PostgreSQL row locks and never blocks or rolls back vector indexing.
        if self._profile_generator is None or not created_chunks:
            return len(created_chunks)
        updater = getattr(self._document_writer, "update_document_profile", None)
        if not callable(updater):
            return len(created_chunks)
        try:
            profile = self._profile_generator.generate(filename=filename, chunks=created_chunks)
            if isinstance(profile, dict) and profile:
                updater(document_id, profile)
        except Exception:
            logger.warning(
                "Document profile persistence failed for %s; vector index remains intact (fail-open).",
                document_id,
                exc_info=True,
            )
        return len(created_chunks)
