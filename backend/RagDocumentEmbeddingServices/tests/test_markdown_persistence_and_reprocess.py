from contextlib import contextmanager
from pathlib import Path
import sys
from types import ModuleType
from unittest.mock import Mock

import pytest

from app.application.documents.use_cases.ingest_existing_document import IngestExistingDocument
from app.domain.documents import Document, DocumentNotFoundError, DocumentStatus
from app.interfaces.api.v1.schemas.document_schema import DocumentMarkdownUpdateRequest
from app.shared.constants import MAX_EXTRACTED_CHARACTERS
from app.shared.errors import ValidationError


class FakeDocumentStore:
    def __init__(self, document: Document) -> None:
        self.document = document
        self.profile: dict | None = None
        self.audit_events: list[dict] = []
        self.markdown_updates: list[tuple[str, str, bool]] = []

    def get_by_id(self, document_id: str) -> Document | None:
        return self.document if self.document.document_id == document_id else None

    @contextmanager
    def indexing_transaction(self, document_id: str):
        if self.document.document_id != document_id:
            raise DocumentNotFoundError(document_id)
        yield

    def update_extracted_markdown(self, document_id: str, markdown: str, *, edited_manually: bool) -> None:
        self.markdown_updates.append((document_id, markdown, edited_manually))
        self.document = Document(
            document_id=self.document.document_id,
            filename=self.document.filename,
            storage_path=self.document.storage_path,
            mime_type=self.document.mime_type,
            status=DocumentStatus.PROCESSED,
            metadata=self.document.metadata,
            owner_user_id=self.document.owner_user_id,
            tenant_id=self.document.tenant_id,
            extracted_markdown=markdown,
            markdown_edited_manually=edited_manually,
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
        self.audit_events.append(
            {
                "tenant_id": tenant_id,
                "actor_user_id": actor_user_id,
                "action": action,
                "resource_id": resource_id,
                "metadata": metadata or {},
            }
        )

    def update_document_profile(self, document_id: str, profile: dict) -> None:
        self.profile = profile


def _synthetic_document(*, extracted_markdown: str | None = None, edited_manually: bool = False) -> Document:
    return Document(
        document_id="doc-synthetic-1",
        filename="Manual_Operativo_A.pdf",
        storage_path="Manual_Operativo_A.pdf",
        mime_type="application/pdf",
        status=DocumentStatus.PROCESSED,
        metadata={"owner_user_id": "42", "tenant_id": "tenant-alpha"},
        owner_user_id="42",
        tenant_id="tenant-alpha",
        extracted_markdown=extracted_markdown,
        markdown_edited_manually=edited_manually,
    )


def test_standard_ingest_persists_extracted_markdown_and_rebuilds_profile():
    store = FakeDocumentStore(_synthetic_document())
    path_resolver = Mock()
    path_resolver.resolve.return_value = Path("/synthetic/Manual_Operativo_A.pdf")
    extractor = Mock()
    extractor.execute.return_value = "# Seccion 1\n\nContenido extraido del archivo original."
    embedding_creator = Mock()
    embedding_creator.execute.return_value = [{"chunk_index": 0, "chunk_content": "# Seccion 1\n\nContenido"}]
    profile_generator = Mock()
    profile_generator.generate.return_value = {"schema_version": 1, "official_title": "Manual Operativo A"}

    use_case = IngestExistingDocument(
        document_reader=store,
        document_writer=store,
        path_resolver=path_resolver,
        content_extractor=extractor,
        embedding_creator=embedding_creator,
        profile_generator=profile_generator,
    )

    chunk_count = use_case.execute("doc-synthetic-1")

    assert chunk_count == 1
    extractor.execute.assert_called_once()
    assert store.document.extracted_markdown == "# Seccion 1\n\nContenido extraido del archivo original."
    assert store.document.markdown_edited_manually is False
    assert store.profile == {"schema_version": 1, "official_title": "Manual Operativo A"}
    assert store.audit_events == []


def test_routine_reindex_preserves_manual_markdown_edit_without_reconverting():
    curated = "# Procedimiento Curado\n\nTexto revisado manualmente."
    store = FakeDocumentStore(_synthetic_document(extracted_markdown=curated, edited_manually=True))
    path_resolver = Mock()
    extractor = Mock()
    embedding_creator = Mock()
    embedding_creator.execute.return_value = [{"chunk_index": 0, "chunk_content": curated}]

    use_case = IngestExistingDocument(
        document_reader=store,
        document_writer=store,
        path_resolver=path_resolver,
        content_extractor=extractor,
        embedding_creator=embedding_creator,
    )

    chunk_count = use_case.execute("doc-synthetic-1")

    assert chunk_count == 1
    extractor.execute.assert_not_called()
    path_resolver.resolve.assert_not_called()
    assert embedding_creator.execute.call_args.kwargs["text"] == curated
    assert store.document.markdown_edited_manually is True


def test_manual_markdown_update_reindexes_and_audits_without_touching_original():
    store = FakeDocumentStore(_synthetic_document())
    path_resolver = Mock()
    extractor = Mock()
    embedding_creator = Mock()
    embedding_creator.execute.return_value = [
        {"chunk_index": 0, "chunk_content": "# Politica General\n\nRegla 1"},
        {"chunk_index": 1, "chunk_content": "## Anexo\n\nDetalle 2"},
    ]
    profile_generator = Mock()
    profile_generator.generate.return_value = {"schema_version": 1, "official_title": "Politica General"}

    use_case = IngestExistingDocument(
        document_reader=store,
        document_writer=store,
        path_resolver=path_resolver,
        content_extractor=extractor,
        embedding_creator=embedding_creator,
        profile_generator=profile_generator,
    )

    chunk_count = use_case.execute(
        "doc-synthetic-1",
        override_markdown="# Politica General\r\n\r\nRegla 1\x00\n## Anexo\n\nDetalle 2",
        actor_user_id="42",
    )

    assert chunk_count == 2
    extractor.execute.assert_not_called()
    path_resolver.resolve.assert_not_called()
    assert store.document.extracted_markdown == "# Politica General\n\nRegla 1\n## Anexo\n\nDetalle 2"
    assert store.document.markdown_edited_manually is True
    assert store.profile == {"schema_version": 1, "official_title": "Politica General"}
    assert len(store.audit_events) == 1
    assert store.audit_events[0]["action"] == "DOCUMENT_MARKDOWN_EDITED"
    assert store.audit_events[0]["actor_user_id"] == "42"
    assert store.audit_events[0]["tenant_id"] == "tenant-alpha"
    assert store.audit_events[0]["resource_id"] == "doc-synthetic-1"
    assert store.audit_events[0]["metadata"]["chunk_count"] == 2


def test_reprocess_from_original_overwrites_manual_edit_and_audits():
    curated = "# Borrador Manual"
    store = FakeDocumentStore(_synthetic_document(extracted_markdown=curated, edited_manually=True))
    path_resolver = Mock()
    path_resolver.resolve.return_value = Path("/synthetic/Manual_Operativo_A.pdf")
    extractor = Mock()
    extractor.execute.return_value = "# Version Reconvenida\n\nContenido fresco desde el archivo original."
    embedding_creator = Mock()
    embedding_creator.execute.return_value = [{"chunk_index": 0, "chunk_content": "# Version Reconvenida"}]
    parser_settings_reader = Mock()
    parser_settings_reader.get_tenant_tier.return_value = "basic"

    use_case = IngestExistingDocument(
        document_reader=store,
        document_writer=store,
        path_resolver=path_resolver,
        content_extractor=extractor,
        embedding_creator=embedding_creator,
        parser_settings_reader=parser_settings_reader,
    )

    use_case.execute("doc-synthetic-1", force_reconvert=True, actor_user_id="42")

    extractor.execute.assert_called_once_with(Path("/synthetic/Manual_Operativo_A.pdf"), "application/pdf", tier="basic")
    assert store.document.extracted_markdown == "# Version Reconvenida\n\nContenido fresco desde el archivo original."
    assert store.document.markdown_edited_manually is False
    assert len(store.audit_events) == 1
    assert store.audit_events[0]["action"] == "DOCUMENT_REPROCESSED"
    assert store.audit_events[0]["metadata"]["tier"] == "basic"
    assert store.audit_events[0]["metadata"]["replaced_manual_edit"] is True


def test_manual_markdown_validation_rejects_empty_and_oversized_without_locking():
    store = FakeDocumentStore(_synthetic_document())
    use_case = IngestExistingDocument(
        document_reader=store,
        document_writer=Mock(),
        path_resolver=Mock(),
        content_extractor=Mock(),
        embedding_creator=Mock(),
    )

    with pytest.raises(ValidationError):
        use_case.execute("doc-synthetic-1", override_markdown="   \x00\n  ")

    with pytest.raises(ValidationError):
        use_case.execute("doc-synthetic-1", override_markdown="x" * (MAX_EXTRACTED_CHARACTERS + 1))

    use_case._document_writer.indexing_transaction.assert_not_called()


def test_routes_enforce_can_manage_document_for_markdown_and_reprocess(monkeypatch):
    if "app.interfaces.api.v1.dependencies" not in sys.modules:
        try:
            import app.interfaces.api.v1.dependencies  # noqa: F401
        except ModuleNotFoundError:
            deps_stub = ModuleType("app.interfaces.api.v1.dependencies")
            deps_stub.get_document_reader = lambda: None  # type: ignore[attr-defined]
            deps_stub.get_document_writer = lambda: None  # type: ignore[attr-defined]
            deps_stub.get_ingest_existing_document = lambda: None  # type: ignore[attr-defined]
            deps_stub.get_upload_document = lambda: None  # type: ignore[attr-defined]
            monkeypatch.setitem(sys.modules, "app.interfaces.api.v1.dependencies", deps_stub)

    from app.interfaces.api.v1.routes.document_routes import reprocess_document, update_document_markdown

    doc = _synthetic_document()
    reader = Mock()
    reader.get_by_id.return_value = doc
    use_case = Mock()
    use_case.execute.return_value = 3

    outsider = {"user_id": 99}
    owner = {"user_id": 42}
    payload = DocumentMarkdownUpdateRequest(markdown="# Titulo Editado\n\nContenido limpio.")

    with pytest.raises(DocumentNotFoundError):
        update_document_markdown(doc.document_id, payload, outsider, reader, use_case)
    with pytest.raises(DocumentNotFoundError):
        reprocess_document(doc.document_id, outsider, reader, use_case)
    use_case.execute.assert_not_called()

    md_response = update_document_markdown(doc.document_id, payload, owner, reader, use_case)
    assert md_response.status == "PROCESSED"
    assert md_response.markdown_edited_manually is True
    assert md_response.chunk_count == 3
    assert use_case.execute.call_args.kwargs["override_markdown"] == payload.markdown
    assert use_case.execute.call_args.kwargs["actor_user_id"] == "42"

    reprocess_response = reprocess_document(doc.document_id, owner, reader, use_case)
    assert reprocess_response.status == "PROCESSED"
    assert use_case.execute.call_args.kwargs["force_reconvert"] is True
    assert use_case.execute.call_args.kwargs["actor_user_id"] == "42"
