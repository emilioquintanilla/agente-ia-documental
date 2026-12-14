from datetime import datetime, timezone
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.application.documents.use_cases.search_documents import SearchDocuments
from app.domain.documents import DocumentSearchResult, DocumentSummary
from app.infrastructure.database.repositories.document_search_repository_pg import DocumentSearchRepositoryPg
from app.interfaces.api.v1.dependencies import get_search_documents
from app.interfaces.api.v1.routes.document_search_routes import router


class _CapturingRepository:
    def __init__(self) -> None:
        self.calls: list[dict] = []

    def search(
        self,
        query: str | None = None,
        status: str | None = None,
        mime_type: str | None = None,
        source: str | None = None,
        limit: int = 20,
        offset: int = 0,
        sort: str = "created_desc",
        lifecycle_status: str | None = None,
    ) -> DocumentSearchResult:
        self.calls.append(
            {
                "query": query,
                "status": status,
                "mime_type": mime_type,
                "source": source,
                "limit": limit,
                "offset": offset,
                "sort": sort,
                "lifecycle_status": lifecycle_status,
            }
        )
        now = datetime.now(timezone.utc)
        return DocumentSearchResult(
            items=[
                DocumentSummary(
                    document_id="doc-v2",
                    filename="Documento_A.md",
                    mime_type="text/markdown",
                    status="PROCESSED",
                    chunk_count=6,
                    created_at=now,
                    updated_at=now,
                    processed_at=now,
                    lifecycle_status=lifecycle_status or "ACTIVE",
                    version_group_id="doc-v1",
                    version_number=2,
                    supersedes_document_id="doc-v1",
                    version_note="Revision trimestral",
                )
            ],
            total=1,
            limit=limit,
            offset=offset,
        )


class _FakeQuery:
    def __init__(self) -> None:
        self.filters: list[object] = []

    def filter(self, *clauses):
        self.filters.extend(clauses)
        return self


def test_search_route_forwards_lifecycle_status_and_serializes_version_fields() -> None:
    repo = _CapturingRepository()
    app = FastAPI()
    app.include_router(router, prefix="/api/v1/documents")
    app.dependency_overrides[get_search_documents] = lambda: SearchDocuments(repo)

    client = TestClient(app)
    response = client.get("/api/v1/documents/search", params={"lifecycle_status": "SUPERSEDED", "limit": 10})

    assert response.status_code == 200
    assert repo.calls[0]["lifecycle_status"] == "SUPERSEDED"
    body = response.json()
    assert body["total"] == 1
    item = body["items"][0]
    assert item["lifecycle_status"] == "SUPERSEDED"
    assert item["version_group_id"] == "doc-v1"
    assert item["version_number"] == 2
    assert item["supersedes_document_id"] == "doc-v1"
    assert item["version_note"] == "Revision trimestral"


def test_repository_apply_filters_handles_lifecycle_status_values() -> None:
    repo = DocumentSearchRepositoryPg(session=SimpleNamespace(), current_user={"sub": "u-1"})

    q_active = _FakeQuery()
    repo._apply_filters(q_active, query=None, status=None, mime_type=None, source=None, lifecycle_status="ACTIVE")
    assert len(q_active.filters) == 1
    assert "lifecycle_status" in str(q_active.filters[0])

    q_all = _FakeQuery()
    repo._apply_filters(q_all, query=None, status=None, mime_type=None, source=None, lifecycle_status="ALL")
    assert len(q_all.filters) == 0


def test_repository_to_summary_maps_version_metadata_with_safe_defaults() -> None:
    repo = DocumentSearchRepositoryPg(session=SimpleNamespace(), current_user={"sub": "u-1"})
    now = datetime.now(timezone.utc)
    doc = SimpleNamespace(
        document_id="doc-legacy",
        filename="Manual_B.md",
        mime_type="text/markdown",
        status="PROCESSED",
        processed_at=now,
        created_at=now,
        updated_at=now,
        lifecycle_status="ACTIVE",
        version_group_id=None,
        version_number=1,
        supersedes_document_id=None,
        version_note=None,
    )

    summary = repo._to_summary(doc, chunk_count=4, snippet="Resumen")
    assert summary.lifecycle_status == "ACTIVE"
    assert summary.version_group_id == "doc-legacy"
    assert summary.version_number == 1
    assert summary.supersedes_document_id is None
    assert summary.version_note is None
