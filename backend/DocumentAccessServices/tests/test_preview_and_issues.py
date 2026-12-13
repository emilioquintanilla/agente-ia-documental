from datetime import UTC, datetime
from unittest.mock import Mock

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pytest

from app.domain.documents import DocumentContent, DocumentFile, DocumentIssue, DocumentVersionItem
from app.interfaces.api.v1.dependencies import get_document_access_repository, get_document_content
from app.interfaces.api.v1.routes.document_access_routes import _file_response, router
from app.shared.error_messages import format_processing_error


def _sample_file(mime_type: str, filename: str) -> DocumentFile:
    now = datetime.now(UTC)
    return DocumentFile(
        document_id="doc-1",
        filename=filename,
        mime_type=mime_type,
        status="PROCESSED",
        storage_path=filename,
        metadata={},
        created_at=now,
        updated_at=now,
    )


@pytest.mark.parametrize(
    "mime_type,filename",
    [
        ("application/pdf", "Manual_A.pdf"),
        ("text/markdown", "Procedimiento_B.md"),
        ("text/plain", "Notas_C.txt"),
    ],
)
def test_preview_allows_inline_types_with_sameorigin_headers(tmp_path, mime_type, filename):
    file_path = tmp_path / filename
    file_path.write_text("# Titulo sintetico\n\nContenido de prueba.", encoding="utf-8")

    preview = _file_response(_sample_file(mime_type, filename), file_path, for_download=False)
    download = _file_response(_sample_file(mime_type, filename), file_path, for_download=True)

    assert preview.headers["x-frame-options"] == "SAMEORIGIN"
    assert preview.headers["content-security-policy"] == "frame-ancestors 'self'"
    assert preview.headers["x-content-type-options"] == "nosniff"
    assert preview.headers["cache-control"] == "private, no-store"
    assert "x-frame-options" not in download.headers
    assert download.headers["x-content-type-options"] == "nosniff"


@pytest.mark.parametrize(
    "mime_type,filename",
    [
        ("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "Documento_A.docx"),
        ("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Matriz_B.xlsx"),
        ("application/vnd.openxmlformats-officedocument.presentationml.presentation", "Presentacion_C.pptx"),
    ],
)
def test_office_binaries_reject_inline_preview_and_preserve_download_mime(tmp_path, mime_type, filename):
    from fastapi import HTTPException

    file_path = tmp_path / filename
    file_path.write_bytes(b"PK\x03\x04synthetic")
    doc = _sample_file(mime_type, filename)

    with pytest.raises(HTTPException) as exc:
        _file_response(doc, file_path, for_download=False)
    assert exc.value.status_code == 415

    download = _file_response(doc, file_path, for_download=True)
    assert download.media_type == mime_type


def test_issues_route_precedes_dynamic_document_id_and_returns_page():
    app = FastAPI()
    app.include_router(router, prefix="/api/v1/documents")
    now = datetime.now(UTC)

    repo = Mock()
    repo.list_issues.return_value = [
        DocumentIssue(
            document_id="doc-failed-1",
            filename="Reporte_Fallido.pdf",
            mime_type="application/pdf",
            status="FAILED",
            processing_error=format_processing_error("Document exceeds the extracted text limit."),
            created_at=now,
            updated_at=now,
            can_manage=True,
            can_delete=True,
        )
    ]
    app.dependency_overrides[get_document_access_repository] = lambda: repo

    client = TestClient(app)
    response = client.get("/api/v1/documents/issues")

    assert response.status_code == 200
    payload = response.json()
    assert len(payload["items"]) == 1
    assert payload["items"][0]["document_id"] == "doc-failed-1"
    assert payload["items"][0]["status"] == "FAILED"
    assert "límite máximo de texto extraíble" in payload["items"][0]["processing_error"]
    assert payload["items"][0]["can_manage"] is True
    assert payload["items"][0]["can_delete"] is True


def test_content_route_exposes_persisted_markdown_fallback_flag_and_profile():
    app = FastAPI()
    app.include_router(router, prefix="/api/v1/documents")
    now = datetime.now(UTC)

    use_case = Mock()
    use_case.execute.return_value = DocumentContent(
        document_id="doc-1",
        filename="Guia_A.pdf",
        content="# Guia A\n\nTexto sintetico.",
        chunk_count=4,
        mime_type="application/pdf",
        status="PROCESSED",
        markdown="# Guia A\n\nTexto sintetico.",
        markdown_is_fallback=True,
        markdown_edited_manually=False,
        markdown_updated_at=now,
        document_profile={
            "schema_version": 1,
            "official_title": "Guia Operativa A",
            "document_type": "guia",
            "executive_summary": "Resumen sintetico.",
            "key_attributes": [{"label": "Vigencia", "value": "2026"}],
            "main_sections": ["Introduccion", "Procedimiento"],
        },
        processing_error=None,
        can_manage=True,
        allow_download=True,
    )
    app.dependency_overrides[get_document_content] = lambda: use_case

    client = TestClient(app)
    response = client.get("/api/v1/documents/doc-1/content")

    assert response.status_code == 200
    body = response.json()
    assert body["markdown"] == "# Guia A\n\nTexto sintetico."
    assert body["markdown_is_fallback"] is True
    assert body["markdown_edited_manually"] is False
    assert body["document_profile"]["official_title"] == "Guia Operativa A"
    assert body["can_manage"] is True
    assert body["allow_download"] is True


def test_format_processing_error_humanizes_known_errors():
    assert format_processing_error(None) is None
    assert format_processing_error("   ") is None
    assert "200 páginas" in (format_processing_error("PDF exceeds the 200-page limit.") or "")
    assert "OCR" in (format_processing_error("Document contains no extractable text.") or "")
    assert "tiempo máximo" in (format_processing_error("MinerU conversion timed out after 180s.") or "")
    assert "dañado" in (format_processing_error("Invalid DOCX archive.") or "")


def test_versions_route_returns_ordered_timeline_and_404_when_inaccessible():
    app = FastAPI()
    app.include_router(router, prefix="/api/v1/documents")
    now = datetime.now(UTC)

    repo = Mock()
    repo.list_versions.side_effect = lambda doc_id: (
        [
            DocumentVersionItem(
                document_id="doc-v2",
                filename="Politica_v2.md",
                mime_type="text/markdown",
                status="PROCESSED",
                lifecycle_status="ACTIVE",
                version_group_id="doc-v1",
                version_number=2,
                supersedes_document_id="doc-v1",
                version_note="Revision anual",
                created_at=now,
                updated_at=now,
                is_current=True,
            ),
            DocumentVersionItem(
                document_id="doc-v1",
                filename="Politica_v1.md",
                mime_type="text/markdown",
                status="PROCESSED",
                lifecycle_status="SUPERSEDED",
                version_group_id="doc-v1",
                version_number=1,
                supersedes_document_id=None,
                version_note=None,
                created_at=now,
                updated_at=now,
                is_current=False,
            ),
        ]
        if doc_id == "doc-v2"
        else None
    )
    app.dependency_overrides[get_document_access_repository] = lambda: repo

    client = TestClient(app)
    res = client.get("/api/v1/documents/doc-v2/versions")
    assert res.status_code == 200
    body = res.json()
    assert body["version_group_id"] == "doc-v1"
    assert [item["version_number"] for item in body["items"]] == [2, 1]
    assert body["items"][0]["lifecycle_status"] == "ACTIVE"
    assert body["items"][1]["lifecycle_status"] == "SUPERSEDED"

    missing = client.get("/api/v1/documents/doc-forbidden/versions")
    assert missing.status_code == 404
