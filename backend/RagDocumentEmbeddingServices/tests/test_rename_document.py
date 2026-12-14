from datetime import UTC, datetime
import sys
from types import ModuleType

import pytest

from app.domain.documents import Document, DocumentNotFoundError, DocumentStatus
from app.domain.documents.title import MAX_DOCUMENT_TITLE_LENGTH, normalize_document_title
from app.interfaces.api.v1.schemas.document_schema import DocumentTitleUpdateRequest
from app.shared.errors import ValidationError


def test_normalize_document_title_preserves_extension_and_trims():
    assert normalize_document_title("  Manual Operativo 2026  ", "archivo_inicial.pdf") == "Manual Operativo 2026.pdf"
    assert normalize_document_title("Manual Operativo 2026.PDF", "archivo_inicial.pdf") == "Manual Operativo 2026.pdf"
    assert normalize_document_title("Procedimiento v2.1", "proc.docx") == "Procedimiento v2.1.docx"
    assert normalize_document_title("Guia general", "documento_sin_extension") == "Guia general"


@pytest.mark.parametrize(
    "bad_title",
    [
        "",
        "    ",
        "../secreto",
        "carpeta/archivo",
        "carpeta\\archivo",
        "manual\x00oculto",
        "manual\ninvalid",
        ".pdf",
        "...",
        "Manual_A.docx",
        "Script.exe",
        "A" * (MAX_DOCUMENT_TITLE_LENGTH + 5),
    ],
)
def test_normalize_document_title_rejects_invalid_or_extension_swap(bad_title):
    with pytest.raises(ValidationError):
        normalize_document_title(bad_title, "Documento_A.pdf")


class _StubReader:
    def __init__(self, doc: Document | None) -> None:
        self._doc = doc

    def get_by_id(self, document_id: str) -> Document | None:
        if self._doc and self._doc.document_id == document_id:
            return self._doc
        return None


class _StubWriter:
    def __init__(self, doc: Document) -> None:
        self._doc = doc
        self.audit_events: list[dict] = []

    def update_document_title(self, document_id: str, raw_title: str, *, actor_user_id=None, authorize=None):
        assert document_id == self._doc.document_id
        assert authorize is None or authorize(self._doc)
        previous_filename = self._doc.filename
        normalized = normalize_document_title(raw_title, previous_filename)
        if normalized == previous_filename:
            return self._doc, previous_filename, False
        self._doc = Document(
            document_id=self._doc.document_id,
            filename=normalized,
            storage_path=self._doc.storage_path,
            mime_type=self._doc.mime_type,
            status=self._doc.status,
            metadata=self._doc.metadata,
            owner_user_id=self._doc.owner_user_id,
            tenant_id=self._doc.tenant_id,
            lifecycle_status=self._doc.lifecycle_status,
            version_group_id=self._doc.version_group_id,
            version_number=self._doc.version_number,
        )
        self.audit_events.append(
            {
                "action": "DOCUMENT_RENAMED",
                "actor_user_id": actor_user_id,
                "previous_filename": previous_filename,
                "new_filename": normalized,
                "timestamp": datetime.now(UTC).isoformat(),
            }
        )
        return self._doc, previous_filename, True


def _sample_document() -> Document:
    return Document(
        document_id="doc-rename-1",
        filename="Documento_A.pdf",
        storage_path="abc123_Documento_A.pdf",
        mime_type="application/pdf",
        status=DocumentStatus.PROCESSED,
        metadata={"tenant_id": "tenant-1", "owner_user_id": "10"},
        owner_user_id="10",
        tenant_id="tenant-1",
    )


def _import_route(monkeypatch):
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

    from app.interfaces.api.v1.routes.document_routes import update_document_title

    return update_document_title


def test_patch_document_title_updates_filename_and_skips_audit_on_noop(monkeypatch):
    update_document_title = _import_route(monkeypatch)
    doc = _sample_document()
    writer = _StubWriter(doc)
    reader = _StubReader(doc)
    owner_user = {
        "user_id": 10,
        "active_tenant_id": "tenant-1",
        "active_role": "TENANT_ADMIN",
        "permissions": ["manage_documents"],
    }

    noop = update_document_title(
        "doc-rename-1",
        DocumentTitleUpdateRequest(title="  Documento_A  "),
        owner_user,
        reader,
        writer,
    )
    assert noop.document_id == "doc-rename-1"
    assert noop.filename == "Documento_A.pdf"
    assert noop.previous_filename == "Documento_A.pdf"
    assert noop.changed is False
    assert len(writer.audit_events) == 0

    renamed = update_document_title(
        "doc-rename-1",
        DocumentTitleUpdateRequest(title="Manual_B Revisado"),
        owner_user,
        reader,
        writer,
    )
    assert renamed.filename == "Manual_B Revisado.pdf"
    assert renamed.previous_filename == "Documento_A.pdf"
    assert renamed.changed is True
    assert writer._doc.storage_path == "abc123_Documento_A.pdf"
    assert len(writer.audit_events) == 1
    assert writer.audit_events[0]["action"] == "DOCUMENT_RENAMED"
    assert writer.audit_events[0]["previous_filename"] == "Documento_A.pdf"
    assert writer.audit_events[0]["new_filename"] == "Manual_B Revisado.pdf"


def test_patch_document_title_rejects_unauthorized_user(monkeypatch):
    update_document_title = _import_route(monkeypatch)
    doc = _sample_document()
    writer = _StubWriter(doc)
    reader = _StubReader(doc)
    other_user = {
        "user_id": 99,
        "active_tenant_id": "tenant-1",
        "active_role": "USER",
        "permissions": ["use_chat"],
    }

    with pytest.raises(DocumentNotFoundError):
        update_document_title(
            "doc-rename-1",
            DocumentTitleUpdateRequest(title="Otro titulo"),
            other_user,
            reader,
            writer,
        )
    assert len(writer.audit_events) == 0
