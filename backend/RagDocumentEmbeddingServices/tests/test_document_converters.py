"""Offline unit tests for swappable DocumentConverter layer, MinerUConverter subprocess contract,
hardware cap enforcement, safe local flash fallback, and MIME fallback detection."""

from __future__ import annotations

from pathlib import Path
import subprocess
from unittest.mock import MagicMock
from zipfile import ZipFile

import pytest

from app.application.documents.use_cases.extract_document_content import ExtractDocumentContent
from app.infrastructure.converters.mineru_converter import (
    DOCX_MIME_TYPE,
    PDF_MIME_TYPE,
    PPTX_MIME_TYPE,
    XLSX_MIME_TYPE,
    MinerUConverter,
    build_mineru_command,
    build_mineru_env,
    resolve_effective_tier,
    strip_embedded_images,
)
from app.infrastructure.converters.pass_through_converter import PassThroughConverter
from app.infrastructure.database.repositories.parser_settings_reader_pg import ParserSettingsReaderPg
from app.interfaces.api.v1.form_utils import detect_mime_type
from app.shared.constants import MAX_EXTRACTED_CHARACTERS
from app.shared.errors import ExtractionError


def _make_valid_office_zip(path: Path) -> Path:
    with ZipFile(path, "w") as archive:
        archive.writestr("[Content_Types].xml", "<Types/>")
        archive.writestr("content.xml", "<doc>Synthetic content</doc>")
    return path


def test_pass_through_converter_handles_markdown_and_plain_text_directly(tmp_path: Path) -> None:
    md_file = tmp_path / "manual_a.md"
    md_file.write_text("# Seccion 1\n\nContenido sintetico de prueba.", encoding="utf-8")
    txt_file = tmp_path / "nota_b.txt"
    txt_file.write_text("Texto plano sintetico.", encoding="utf-8")

    converter = PassThroughConverter()
    extractor = ExtractDocumentContent([converter])

    md_out = extractor.execute(str(md_file), "text/markdown", tier="basic")
    txt_out = extractor.execute(str(txt_file), "text/plain", tier="basic")

    assert "Seccion 1" in md_out
    assert "Contenido sintetico de prueba." in md_out
    assert "Texto plano sintetico." in txt_out


def test_mineru_env_enforces_local_only_cache_paths_and_memory_controls() -> None:
    env = build_mineru_env(
        mineru_home="/app/mineru_home",
        model_source="local",
        base_env={
            "PATH": "/usr/bin",
            "HOME": "/home/embedding",
            "MINERU_API_KEY": "secret-should-be-stripped",
            "MINERU_API_URL": "https://remote.invalid",
            "MINERU_REMOTE_URL": "https://remote.invalid",
        },
    )
    assert "MINERU_API_KEY" not in env
    assert "MINERU_API_URL" not in env
    assert "MINERU_REMOTE_URL" not in env
    assert env["HOME"] == "/app/mineru_home"
    assert env["XDG_CACHE_HOME"] == "/app/mineru_home/.cache"
    assert env["HF_HOME"] == "/app/mineru_home/.cache/huggingface"
    assert env["HF_XET_CACHE"] == "/app/mineru_home/.cache/huggingface/xet"
    assert env["MINERU_HOME"] == "/app/mineru_home"
    assert env["MINERU_MODEL_SOURCE"] == "local"
    assert env["MINERU_MALLOC_TRIM"] == "1"
    assert env["MINERU_MODEL_ONNX_DEVICE"] == "cpu"
    assert env["MINERU_INTRA_OP_NUM_THREADS"] == "2"
    assert env["MINERU_INTER_OP_NUM_THREADS"] == "1"
    assert env["MINERU_TELEMETRY_DISABLED"] == "1"
    assert env["MINERU_UPDATE_CHECK_ENABLED"] == "false"


def test_mineru_command_uses_mineru_kit_parse_and_never_remote() -> None:
    cmd = build_mineru_command(
        binary="mineru-kit",
        input_path="/tmp/doc.pdf",
        output_path="/tmp/out.md",
        tier="basic",
    )
    assert cmd[:4] == ["mineru-kit", "parse", "/tmp/doc.pdf", "-o"]
    assert "--tier" in cmd and cmd[cmd.index("--tier") + 1] == "basic"
    assert "--remote" not in cmd
    assert "--remote-url" not in cmd
    assert "--api-key" not in cmd


def test_resolve_effective_tier_forces_flash_for_office_and_clamps_pdf_to_max_tier() -> None:
    for office_mime in (DOCX_MIME_TYPE, XLSX_MIME_TYPE, PPTX_MIME_TYPE):
        assert (
            resolve_effective_tier("standard", mime_type=office_mime, default_tier="basic", max_tier="standard")
            == "flash"
        )

    assert resolve_effective_tier(None, mime_type=PDF_MIME_TYPE, default_tier="flash", max_tier="basic") == "flash"
    assert resolve_effective_tier("basic", mime_type=PDF_MIME_TYPE, default_tier="flash", max_tier="basic") == "basic"
    assert (
        resolve_effective_tier("standard", mime_type=PDF_MIME_TYPE, default_tier="flash", max_tier="basic")
        == "basic"
    )
    assert (
        resolve_effective_tier("advanced", mime_type=PDF_MIME_TYPE, default_tier="flash", max_tier="basic")
        == "flash"
    )
    assert (
        resolve_effective_tier("standard", mime_type=PDF_MIME_TYPE, default_tier="flash", max_tier="standard")
        == "standard"
    )


def test_mineru_converter_office_uses_flash_without_remote(tmp_path: Path) -> None:
    docx_file = _make_valid_office_zip(tmp_path / "manual_b.docx")
    recorded_calls: list[tuple[list[str], dict[str, str]]] = []

    def fake_runner(cmd: list[str], *, env: dict[str, str], **kwargs) -> subprocess.CompletedProcess:
        recorded_calls.append((cmd, env))
        out_path = Path(cmd[cmd.index("-o") + 1])
        out_path.write_text("# Documento B\n\nTabla y texto extraido localmente.", encoding="utf-8")
        return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

    converter = MinerUConverter(default_tier="basic", max_tier="standard", runner=fake_runner)
    result = converter.convert(str(docx_file), DOCX_MIME_TYPE, tier="standard")

    assert "Documento B" in result
    assert len(recorded_calls) == 1
    cmd, env = recorded_calls[0]
    assert cmd[0] == "mineru-kit"
    assert cmd[cmd.index("--tier") + 1] == "flash"
    assert "--remote" not in cmd
    assert env["MINERU_MODEL_SOURCE"] == "local"
    assert env["MINERU_MALLOC_TRIM"] == "1"


def test_mineru_converter_pdf_basic_falls_back_safely_to_local_flash_when_models_missing(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    pdf_file = tmp_path / "documento_a.pdf"
    pdf_file.write_bytes(b"%PDF-1.4\n%%EOF\n")
    invocations: list[list[str]] = []

    def fake_runner(cmd: list[str], *, env: dict[str, str], **kwargs) -> subprocess.CompletedProcess:
        invocations.append(cmd)
        tier_used = cmd[cmd.index("--tier") + 1]
        if tier_used == "basic":
            return subprocess.CompletedProcess(
                cmd,
                1,
                stdout="",
                stderr=(
                    "Error: Model repo MinerU-4_models_onnx is not ready under "
                    "/app/mineru_home/models/MinerU-4_models_onnx; missing or invalid."
                ),
            )
        out_path = Path(cmd[cmd.index("-o") + 1])
        out_path.write_text("# Documento A\n\nTexto recuperado con fallback local flash.", encoding="utf-8")
        return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

    converter = MinerUConverter(default_tier="flash", max_tier="basic", runner=fake_runner)
    with caplog.at_level("WARNING"):
        result = converter.convert(str(pdf_file), PDF_MIME_TYPE, tier="basic")

    assert "fallback local flash" in result
    assert len(invocations) == 2
    assert invocations[0][invocations[0].index("--tier") + 1] == "basic"
    assert invocations[1][invocations[1].index("--tier") + 1] == "flash"
    assert invocations[1][invocations[1].index("--ocr-mode") + 1] == "txt"
    assert all("--remote" not in cmd for cmd in invocations)
    assert any("falling back safely to local 'flash'" in rec.message for rec in caplog.records)


def test_mineru_converter_strips_massive_base64_images_and_preserves_text_and_tables(tmp_path: Path) -> None:
    pdf_file = tmp_path / "folleto_sintetico.pdf"
    pdf_file.write_bytes(b"%PDF-1.4\n%%EOF\n")
    giant_b64_png = "A" * (MAX_EXTRACTED_CHARACTERS // 2 + 50_000)
    giant_b64_jpg = "B" * (MAX_EXTRACTED_CHARACTERS // 2 + 50_000)
    raw_markdown = (
        "# Documento Sintetico A\n\n"
        "Resumen operativo de cuatro paginas.\n\n"
        f"![Figura 1](data:image/png;base64,{giant_b64_png})\n\n"
        "| Campo | Valor |\n"
        "| --- | --- |\n"
        "| Codigo | DOC-001 |\n"
        "| Plazo | 30 dias |\n\n"
        f'<img alt="Foto 2" src="data:image/jpeg;base64,{giant_b64_jpg}" />\n\n'
        "Residual: data:image/webp;base64,UklGRhIAAABXRUJQVlA4\n\n"
        "## Conclusion\n\n"
        "Texto final conservado intacto."
    )
    assert len(raw_markdown) > MAX_EXTRACTED_CHARACTERS

    def fake_runner(cmd: list[str], **kwargs) -> subprocess.CompletedProcess:
        out_path = Path(cmd[cmd.index("-o") + 1])
        out_path.write_text(raw_markdown, encoding="utf-8")
        return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

    converter = MinerUConverter(default_tier="flash", max_tier="basic", runner=fake_runner)
    result = converter.convert(str(pdf_file), PDF_MIME_TYPE, tier="flash")

    assert "data:image/" not in result
    assert "<img" not in result
    assert "# Documento Sintetico A" in result
    assert "| Codigo | DOC-001 |" in result
    assert "| Plazo | 30 dias |" in result
    assert "## Conclusion" in result
    assert "Texto final conservado intacto." in result
    assert len(result) < 500


def test_mineru_converter_rejects_real_text_exceeding_limit_and_logs_numeric_counts_only(
    tmp_path: Path, caplog: pytest.LogCaptureFixture
) -> None:
    pdf_file = tmp_path / "manual_extenso.pdf"
    pdf_file.write_bytes(b"%PDF-1.4\n%%EOF\n")
    sentinel_phrase = "CONFIDENTIAL_SENTINEL_MUST_NOT_APPEAR_IN_LOGS"
    oversized_text = f"{sentinel_phrase}\n" + ("x" * (MAX_EXTRACTED_CHARACTERS + 25))
    raw_markdown = f"![Logo](data:image/png;base64,AAAA)\n\n{oversized_text}"

    def fake_runner(cmd: list[str], **kwargs) -> subprocess.CompletedProcess:
        out_path = Path(cmd[cmd.index("-o") + 1])
        out_path.write_text(raw_markdown, encoding="utf-8")
        return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

    converter = MinerUConverter(default_tier="flash", max_tier="basic", runner=fake_runner)
    with caplog.at_level("WARNING"):
        with pytest.raises(ExtractionError, match="extracted text limit"):
            converter.convert(str(pdf_file), PDF_MIME_TYPE, tier="flash")

    warnings = [rec.message for rec in caplog.records if rec.levelname == "WARNING"]
    assert any("raw_chars=" in msg and "sanitized_chars=" in msg for msg in warnings)
    assert all(sentinel_phrase not in msg for msg in warnings)


def test_strip_embedded_images_handles_reference_style_and_plain_markdown() -> None:
    plain = "# Titulo\n\nParrafo sin imagenes."
    assert strip_embedded_images(plain) == plain

    with_ref = (
        "# Seccion 2\n\n"
        "[img1]: data:image/png;base64,iVBORw0KGgoAAAANSUhEUg==\n\n"
        "Parrafo preservado."
    )
    cleaned = strip_embedded_images(with_ref)
    assert "data:image/" not in cleaned
    assert "# Seccion 2" in cleaned
    assert "Parrafo preservado." in cleaned


def test_mineru_converter_raises_extraction_error_on_timeout(tmp_path: Path) -> None:
    pdf_file = tmp_path / "largo.pdf"
    pdf_file.write_bytes(b"%PDF-1.4\n%%EOF\n")

    def timeout_runner(cmd: list[str], **kwargs):
        raise subprocess.TimeoutExpired(cmd=cmd, timeout=10)

    converter = MinerUConverter(timeout_seconds=10, runner=timeout_runner)
    with pytest.raises(ExtractionError, match="timed out"):
        converter.convert(str(pdf_file), PDF_MIME_TYPE, tier="flash")


def test_mineru_converter_rejects_corrupt_office_archive_before_subprocess(tmp_path: Path) -> None:
    corrupt_docx = tmp_path / "corrupto.docx"
    corrupt_docx.write_bytes(b"not a zip archive")
    called = False

    def should_not_run(cmd: list[str], **kwargs):
        nonlocal called
        called = True
        return subprocess.CompletedProcess(cmd, 0, stdout="", stderr="")

    converter = MinerUConverter(runner=should_not_run)
    with pytest.raises(ExtractionError, match="Invalid Office archive"):
        converter.convert(str(corrupt_docx), DOCX_MIME_TYPE)
    assert called is False


def test_parser_settings_reader_reads_tier_and_fails_open_on_sql_error() -> None:
    session = MagicMock()
    session.begin_nested.return_value.__enter__.return_value = None
    session.execute.return_value.mappings.return_value.first.return_value = {"config": {"tier": "basic"}}

    reader = ParserSettingsReaderPg(session)
    assert reader.get_tenant_tier("tenant-synthetic-1") == "basic"
    assert reader.get_tenant_tier(None) is None

    from sqlalchemy.exc import SQLAlchemyError

    session.execute.side_effect = SQLAlchemyError("permission denied")
    assert reader.get_tenant_tier("tenant-synthetic-1") is None


def test_detect_mime_type_uses_extension_when_browser_sends_octet_stream() -> None:
    class _StubUpload:
        def __init__(self, filename: str, content_type: str | None) -> None:
            self.filename = filename
            self.content_type = content_type

    assert detect_mime_type(_StubUpload("guia.md", "application/octet-stream")) == "text/markdown"
    assert detect_mime_type(_StubUpload("informe.pdf", "application/octet-stream")) == PDF_MIME_TYPE
    assert detect_mime_type(_StubUpload("manual.docx", "application/octet-stream")) == DOCX_MIME_TYPE
    assert detect_mime_type(_StubUpload("datos.xlsx", None)) == XLSX_MIME_TYPE
    assert detect_mime_type(_StubUpload("presentacion.pptx", "")) == PPTX_MIME_TYPE
