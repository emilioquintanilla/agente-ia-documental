from contextlib import contextmanager
from io import BytesIO
from pathlib import Path
import sys
from types import ModuleType
from unittest.mock import Mock

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from app.application.documents.use_cases.ingest_existing_document import IngestExistingDocument
from app.application.documents.use_cases.upload_document import UploadDocument
from app.domain.documents import Document, DocumentNotFoundError, DocumentStatus
from app.interfaces.api.upload_limits import UploadBodyLimitMiddleware
from app.interfaces.api.v1.schemas.document_schema import DocumentLifecycleUpdateRequest
from app.shared.constants import MAX_UPLOAD_BODY_BYTES
from app.shared.errors import ExtractionError


class InMemoryVersionStore:
    def __init__(self) -> None:
        self.docs: dict[str, Document] = {}
        self.audit_events: list[dict] = []
        self._seq = 0

    def add(self, doc: Document) -> None:
        self.docs[doc.document_id] = doc

    def get_by_id(self, document_id: str) -> Document | None:
        return self.docs.get(document_id)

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
        authorize=None,
    ) -> Document:
        base = self.docs.get(base_document_id)
        if base is None or (authorize is not None and not authorize(base)):
            raise DocumentNotFoundError(base_document_id)
        group_id = base.version_group_id or base.document_id
        family = [d for d in self.docs.values() if (d.version_group_id or d.document_id) == group_id]
        next_ver = max((d.version_number for d in family), default=1) + 1
        self._seq += 1
        new_id = f"doc-ver-{self._seq}"
        base_meta = dict(base.metadata or {})
        merged_meta = dict(actor_metadata or {})
        merged_meta["tenant_id"] = base.tenant_id
        merged_meta["owner_user_id"] = base.owner_user_id
        if base_meta.get("owner_groups"):
            merged_meta["owner_groups"] = list(base_meta["owner_groups"])
        if base_meta.get("visibility"):
            merged_meta["visibility"] = base_meta["visibility"]
        if base_meta.get("folder_id"):
            merged_meta["folder_id"] = base_meta["folder_id"]

        new_doc = Document(
            document_id=new_id,
            filename=filename,
            storage_path=storage_path,
            mime_type=mime_type,
            status=DocumentStatus.PENDING,
            metadata=merged_meta,
            owner_user_id=base.owner_user_id,
            tenant_id=base.tenant_id,
            lifecycle_status="DRAFT",
            version_group_id=group_id,
            version_number=next_ver,
            supersedes_document_id=base.document_id,
            version_note=version_note,
        )
        self.docs[new_id] = new_doc
        self.record_audit_event(
            tenant_id=base.tenant_id,
            actor_user_id=actor_user_id,
            action="DOCUMENT_VERSION_CREATED",
            resource_id=new_id,
            metadata={"version_group_id": group_id, "version_number": next_ver},
        )
        return new_doc

    @contextmanager
    def indexing_transaction(self, document_id: str):
        doc = self.docs.get(document_id)
        if doc is None:
            raise DocumentNotFoundError(document_id)
        try:
            yield
            current = self.docs[document_id]
            self.docs[document_id] = Document(
                **{**current.__dict__, "status": DocumentStatus.PROCESSED, "processing_error": None}
            )
        except Exception as exc:
            current = self.docs[document_id]
            self.docs[document_id] = Document(
                **{**current.__dict__, "status": DocumentStatus.FAILED, "processing_error": str(exc)}
            )
            raise

    def promote_version_in_active_transaction(self, document_id: str) -> list[str]:
        target = self.docs[document_id]
        group_id = target.version_group_id or target.document_id
        superseded: list[str] = []
        # Demote active siblings BEFORE promoting target (mirrors single-active unique index safety).
        for doc_id, sibling in list(self.docs.items()):
            if doc_id != document_id and (sibling.version_group_id or sibling.document_id) == group_id:
                if sibling.lifecycle_status == "ACTIVE":
                    self.docs[doc_id] = Document(**{**sibling.__dict__, "lifecycle_status": "SUPERSEDED"})
                    superseded.append(doc_id)
        self.docs[document_id] = Document(**{**self.docs[document_id].__dict__, "lifecycle_status": "ACTIVE"})
        return superseded

    def record_audit_event(self, *, tenant_id, actor_user_id, action, resource_id, metadata=None) -> None:
        self.audit_events.append(
            {
                "tenant_id": tenant_id,
                "actor_user_id": actor_user_id,
                "action": action,
                "resource_id": resource_id,
                "metadata": metadata or {},
            }
        )


class FakeStorage:
    def __init__(self, tmp_path: Path) -> None:
        self._base_path = tmp_path

    def save(self, filename: str, file_obj) -> tuple[str, int]:
        raw = file_obj.read()
        target = self._base_path / filename
        target.write_bytes(raw)
        return filename, len(raw)

    def remove(self, storage_path: str) -> None:
        target = self._base_path / storage_path
        if target.exists():
            target.unlink()


def _base_v1_doc() -> Document:
    return Document(
        document_id="doc-v1",
        filename="Procedimiento_Operativo.md",
        storage_path="Procedimiento_Operativo.md",
        mime_type="text/markdown",
        status=DocumentStatus.PROCESSED,
        metadata={
            "tenant_id": "tenant-alpha",
            "owner_user_id": "42",
            "owner_groups": ["operaciones"],
            "visibility": "group",
            "folder_id": "folder-ops",
        },
        owner_user_id="42",
        tenant_id="tenant-alpha",
        lifecycle_status="ACTIVE",
        version_group_id="doc-v1",
        version_number=1,
    )


def test_new_version_promotes_only_after_processed_and_inherits_metadata(tmp_path):
    store = InMemoryVersionStore()
    store.add(_base_v1_doc())
    storage = FakeStorage(tmp_path)
    path_resolver = Mock()
    path_resolver.resolve.side_effect = lambda rel: tmp_path / rel
    extractor = Mock()
    extractor.execute.return_value = "# Procedimiento v2\n\nContenido actualizado."
    embedding_creator = Mock()
    embedding_creator.execute.return_value = [{"chunk_index": 0, "chunk_content": "# Procedimiento v2"}]

    ingestion = IngestExistingDocument(store, store, path_resolver, extractor, embedding_creator)
    uploader = UploadDocument(store, storage, ingestion)

    v2 = uploader.execute_new_version(
        base_document_id="doc-v1",
        filename="Procedimiento_Operativo_v2.md",
        mime_type="text/markdown",
        file=BytesIO(b"# Procedimiento v2\n\nContenido actualizado."),
        actor_metadata={"owner_user_id": "99", "tenant_id": "other-tenant"},
        target_lifecycle="ACTIVE",
        version_note="Actualizacion anual",
        actor_user_id="99",
    )

    assert v2.version_number == 2
    assert v2.version_group_id == "doc-v1"
    assert v2.supersedes_document_id == "doc-v1"
    assert v2.status == DocumentStatus.PROCESSED
    assert v2.lifecycle_status == "ACTIVE"
    assert store.docs["doc-v1"].lifecycle_status == "SUPERSEDED"
    assert store.docs[v2.document_id].tenant_id == "tenant-alpha"
    assert store.docs[v2.document_id].metadata["folder_id"] == "folder-ops"
    assert store.docs[v2.document_id].metadata["owner_groups"] == ["operaciones"]
    actions = [ev["action"] for ev in store.audit_events]
    assert "DOCUMENT_VERSION_CREATED" in actions
    assert "DOCUMENT_LIFECYCLE_UPDATED" in actions


def test_failed_new_version_preserves_active_v1_and_retry_stays_draft(tmp_path):
    store = InMemoryVersionStore()
    store.add(_base_v1_doc())
    storage = FakeStorage(tmp_path)
    path_resolver = Mock()
    path_resolver.resolve.side_effect = lambda rel: tmp_path / rel
    extractor = Mock()
    extractor.execute.side_effect = ExtractionError("Document contains no extractable text.")
    embedding_creator = Mock()

    ingestion = IngestExistingDocument(store, store, path_resolver, extractor, embedding_creator)
    uploader = UploadDocument(store, storage, ingestion)

    with pytest.raises(ExtractionError):
        uploader.execute_new_version(
            base_document_id="doc-v1",
            filename="Procedimiento_Operativo_v2.pdf",
            mime_type="application/pdf",
            file=BytesIO(b"%PDF-1.4 synthetic"),
            target_lifecycle="ACTIVE",
            actor_user_id="42",
        )

    # Operational safety: v1 remains ACTIVE and untouched; v2 is FAILED and DRAFT.
    assert store.docs["doc-v1"].lifecycle_status == "ACTIVE"
    v2_id = "doc-ver-1"
    assert store.docs[v2_id].status == DocumentStatus.FAILED
    assert store.docs[v2_id].lifecycle_status == "DRAFT"

    # Retrying later via /reprocess (promote_to_active=False) completes in DRAFT without displacing v1.
    extractor.execute.side_effect = None
    extractor.execute.return_value = "# Procedimiento v2 recuperado\n\nTexto valido."
    embedding_creator.execute.return_value = [{"chunk_index": 0, "chunk_content": "# Procedimiento v2"}]

    ingestion.execute(v2_id, force_reconvert=True, actor_user_id="42")

    assert store.docs[v2_id].status == DocumentStatus.PROCESSED
    assert store.docs[v2_id].lifecycle_status == "DRAFT"
    assert store.docs["doc-v1"].lifecycle_status == "ACTIVE"


def test_upload_body_limit_middleware_protects_versions_endpoint():
    app = FastAPI()
    app.add_middleware(UploadBodyLimitMiddleware)

    @app.get("/api/v1/health")
    def _dummy_health():
        return {"status": "ok"}

    @app.post("/api/v1/documents/{document_id}/versions")
    def _dummy_versions(document_id: str):
        return {"ok": True}

    with TestClient(app) as client:
        health = client.get("/api/v1/health")
        assert health.status_code == 200
        oversized = client.post(
            "/api/v1/documents/doc-v1/versions",
            headers={"Content-Length": str(MAX_UPLOAD_BODY_BYTES + 1)},
            content=b"x",
        )
        assert oversized.status_code == 413


def test_lifecycle_route_enforces_can_manage_document(monkeypatch):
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

    from app.interfaces.api.v1.routes.document_routes import update_document_lifecycle

    base = _base_v1_doc()
    reader = Mock()
    reader.get_by_id.return_value = base
    writer = Mock()
    writer.update_lifecycle_status.return_value = (
        Document(**{**base.__dict__, "lifecycle_status": "SUPERSEDED", "version_note": "Reemplazada"}),
        [],
    )

    payload = DocumentLifecycleUpdateRequest(lifecycle_status="SUPERSEDED", version_note="Reemplazada")
    with pytest.raises(DocumentNotFoundError):
        update_document_lifecycle("doc-v1", payload, {"user_id": 99}, reader, writer)
    writer.update_lifecycle_status.assert_not_called()

    response = update_document_lifecycle("doc-v1", payload, {"user_id": 42}, reader, writer)
    assert response.lifecycle_status == "SUPERSEDED"
    assert response.version_note == "Reemplazada"
    assert writer.update_lifecycle_status.call_args.kwargs["actor_user_id"] == "42"
