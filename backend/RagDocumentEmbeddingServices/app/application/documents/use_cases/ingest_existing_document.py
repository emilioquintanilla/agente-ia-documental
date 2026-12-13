from collections.abc import Callable
import logging

from app.application.documents.ports import DocumentReader, DocumentWriter
from app.application.documents.use_cases.extract_document_content import ExtractDocumentContent
from app.application.embeddings.use_cases.create_document_embeddings import CreateDocumentEmbeddings
from app.domain.documents import Document, DocumentNotFoundError

logger = logging.getLogger(__name__)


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

    def execute(self, document_id: str, authorize: Callable[[Document], bool] | None = None) -> None:
        filename = ""
        created_chunks: list = []
        with self._document_writer.indexing_transaction(document_id):
            document = self._document_reader.get_by_id(document_id)
            if document is None or (authorize is not None and not authorize(document)):
                raise DocumentNotFoundError(f"Document {document_id} was not found.")
            filename = document.filename
            file_path = self._path_resolver.resolve(document.storage_path)
            tenant_tier = None
            tier_reader = getattr(self._parser_settings_reader, "get_tenant_tier", None)
            if callable(tier_reader):
                tenant_tier = tier_reader(document.tenant_id)
            if tenant_tier is not None:
                text = self._content_extractor.execute(file_path, document.mime_type, tier=tenant_tier)
            else:
                text = self._content_extractor.execute(file_path, document.mime_type)
            metadata = {
                **(document.metadata or {}),
                "filename": document.filename,
                "mime_type": document.mime_type,
                "storage_path": document.storage_path,
            }
            created_chunks = self._embedding_creator.execute(document_id=document_id, text=text, metadata=metadata) or []

        # Fail-open profile generation runs AFTER the indexing transaction commits so external LLM I/O
        # never holds PostgreSQL row locks and never blocks or rolls back vector indexing.
        if self._profile_generator is None or not created_chunks:
            return
        updater = getattr(self._document_writer, "update_document_profile", None)
        if not callable(updater):
            return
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
