from contextlib import contextmanager
import io
import json
from urllib import error as urllib_error

from app.application.documents.use_cases.ingest_existing_document import IngestExistingDocument
from app.domain.documents import Document, DocumentStatus
from app.domain.embeddings import DocumentChunk
from app.infrastructure.ai.document_profile_generator import (
    GroqDocumentProfileGenerator,
    build_representative_sample,
    normalize_document_profile,
    parse_profile_json,
)


class _FakeHTTPResponse:
    def __init__(self, payload: dict) -> None:
        self._body = json.dumps(payload).encode("utf-8")

    def read(self) -> bytes:
        return self._body

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


def _chunk(idx: int, content: str, section: str | None = None) -> DocumentChunk:
    meta = {"filename": "Documento_A.md"}
    if section:
        meta["section"] = section
    return DocumentChunk(
        document_id="doc-a",
        chunk_index=idx,
        content=content,
        metadata=meta,
    )


def test_representative_sample_is_bounded_and_captures_deep_structurally_dense_chunks():
    chunks = [
        _chunk(i, f"Bloque narrativo {i} con texto descriptivo general sin tablas ni pares clave valor. " * 6, f"Sección {i}")
        for i in range(40)
    ]
    chunks[32] = _chunk(
        32,
        "Parámetros técnicos:\nPlazo: 15 días\nVigencia: 24 meses\nSoporte: 24/7\nCódigo: REG-2026-01",
        "Datos Generales",
    )

    sample = build_representative_sample("Documento_A.md", chunks, max_chars=4_000)
    assert len(sample) <= 4_000
    assert "Estructura detectada:" in sample
    assert "REG-2026-01" in sample
    assert "[Fragmento #32" in sample


def test_profile_generator_parses_markdown_fenced_json_and_normalizes_schema():
    fenced_json = """```json
    {
      "official_title": "Manual Operativo Alfa",
      "document_type": "manual",
      "executive_summary": "Establece lineamientos de operación, plazos de entrega y control de calidad.",
      "key_attributes": [
        {"key": "Plazo", "value": "15 días hábiles"},
        {"key": "Vigencia", "value": "24 meses"}
      ],
      "main_sections": ["1. Alcance", "2. Procedimientos", "1. Alcance"]
    }
    ```"""
    parsed = parse_profile_json(fenced_json)
    assert parsed is not None
    normalized = normalize_document_profile(parsed, filename="Documento_A.md")
    assert normalized == {
        "schema_version": 1,
        "official_title": "Manual Operativo Alfa",
        "document_type": "manual",
        "executive_summary": "Establece lineamientos de operación, plazos de entrega y control de calidad.",
        "key_attributes": {"Plazo": "15 días hábiles", "Vigencia": "24 meses"},
        "main_sections": ["1. Alcance", "2. Procedimientos"],
    }

    captured_requests: list[dict] = []

    def fake_urlopen(req, timeout=0):
        captured_requests.append(json.loads(req.data.decode("utf-8")))
        return _FakeHTTPResponse({"choices": [{"message": {"content": fenced_json}}]})

    gen = GroqDocumentProfileGenerator(
        api_key="synthetic-key",
        model="fixture-model",
        max_completion_tokens=900,
        urlopen_fn=fake_urlopen,
        sleep_fn=lambda _: None,
    )
    profile = gen.generate(
        filename="Documento_A.md",
        chunks=[_chunk(0, "Plazo: 15 días hábiles. Vigencia: 24 meses.", "Datos Generales")],
    )
    assert profile is not None
    assert profile["official_title"] == "Manual Operativo Alfa"
    assert profile["key_attributes"]["Plazo"] == "15 días hábiles"
    assert captured_requests[0]["max_completion_tokens"] == 900
    assert captured_requests[0]["response_format"] == {"type": "json_object"}


def test_profile_generator_sends_explicit_user_agent_and_accept_headers():
    captured_headers: list[dict[str, str]] = []

    def fake_urlopen(req, timeout=0):
        captured_headers.append(
            {
                "user_agent": req.get_header("User-agent") or "",
                "accept": req.get_header("Accept") or "",
                "content_type": req.get_header("Content-type") or "",
            }
        )
        return _FakeHTTPResponse(
            {
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "official_title": "Documento A",
                                    "document_type": "manual",
                                    "executive_summary": "Resumen sintético de verificación.",
                                    "key_attributes": {"Plazo": "10 días"},
                                    "main_sections": ["1. Alcance"],
                                }
                            )
                        }
                    }
                ]
            }
        )

    gen = GroqDocumentProfileGenerator(
        api_key="synthetic-key",
        urlopen_fn=fake_urlopen,
        sleep_fn=lambda _: None,
    )
    profile = gen.generate(
        filename="Documento_A.md",
        chunks=[_chunk(0, "Plazo: 10 días hábiles para revisión interna.", "1. Alcance")],
    )
    assert profile is not None
    assert len(captured_headers) == 1
    assert captured_headers[0]["user_agent"] == "KronDocs-Worker/1.0"
    assert captured_headers[0]["accept"] == "application/json"
    assert captured_headers[0]["content_type"] == "application/json"


def test_profile_generator_retries_on_http_429_with_backoff_and_succeeds():
    attempts = 0
    sleeps: list[float] = []

    def fake_urlopen(req, timeout=0):
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise urllib_error.HTTPError(
                url=req.full_url,
                code=429,
                msg="Too Many Requests",
                hdrs={"Retry-After": "1.5"},
                fp=io.BytesIO(b"{}"),
            )
        return _FakeHTTPResponse(
            {
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "official_title": "Procedimiento C",
                                    "document_type": "procedimiento",
                                    "executive_summary": "Describe los pasos de verificación periódica.",
                                    "key_attributes": {"Frecuencia": "Mensual"},
                                    "main_sections": ["1. Verificación"],
                                }
                            )
                        }
                    }
                ]
            }
        )

    gen = GroqDocumentProfileGenerator(
        api_key="synthetic-key",
        max_retries_429=2,
        urlopen_fn=fake_urlopen,
        sleep_fn=sleeps.append,
    )
    profile = gen.generate(
        filename="Procedimiento_C.md",
        chunks=[_chunk(0, "Frecuencia: Mensual. Pasos de verificación periódica.", "1. Verificación")],
    )
    assert attempts == 2
    assert sleeps == [1.5]
    assert profile is not None
    assert profile["key_attributes"] == {"Frecuencia": "Mensual"}


def test_profile_generator_fails_open_on_missing_key_http_error_or_invalid_json():
    sample_chunks = [_chunk(0, "Contenido verificable de ejemplo con plazo de 10 días.", "Alcance")]

    # 1. Missing API key -> None (zero HTTP calls).
    called = False

    def should_not_call(req, timeout=0):
        nonlocal called
        called = True
        raise AssertionError("Must not call network without API key")

    assert GroqDocumentProfileGenerator(api_key="", urlopen_fn=should_not_call).generate(
        filename="Documento_A.md",
        chunks=sample_chunks,
    ) is None
    assert called is False

    # 2. HTTP 500 error -> None (fail-open).
    def http_500(req, timeout=0):
        raise urllib_error.HTTPError(req.full_url, 500, "Server Error", hdrs={}, fp=io.BytesIO(b""))

    assert GroqDocumentProfileGenerator(api_key="synthetic-key", urlopen_fn=http_500, sleep_fn=lambda _: None).generate(
        filename="Documento_A.md",
        chunks=sample_chunks,
    ) is None

    # 3. Invalid non-JSON output -> None (fail-open).
    def invalid_json(req, timeout=0):
        return _FakeHTTPResponse({"choices": [{"message": {"content": "Texto libre sin formato JSON"}}]})

    assert GroqDocumentProfileGenerator(api_key="synthetic-key", urlopen_fn=invalid_json).generate(
        filename="Documento_A.md",
        chunks=sample_chunks,
    ) is None


def test_ingest_existing_document_saves_profile_after_commit_and_fails_open_without_touching_chunks():
    events: list[str] = []

    class _FakeReader:
        def get_by_id(self, document_id: str) -> Document:
            return Document(
                document_id=document_id,
                filename="Manual_B.md",
                storage_path="uploads/Manual_B.md",
                mime_type="text/markdown",
                status=DocumentStatus.PENDING,
                metadata={"owner_user_id": "42"},
            )

    class _FakeWriter:
        def __init__(self) -> None:
            self.saved_profiles: list[tuple[str, dict]] = []

        @contextmanager
        def indexing_transaction(self, document_id: str):
            events.append("tx_begin")
            yield
            events.append("tx_commit")

        def update_document_profile(self, document_id: str, profile: dict) -> None:
            events.append("profile_update")
            self.saved_profiles.append((document_id, profile))

    class _FakePathResolver:
        def resolve(self, storage_path: str) -> str:
            return storage_path

    class _FakeExtractor:
        def execute(self, file_path: str, mime_type: str) -> str:
            return "# Manual B\n\nPlazo: 20 días."

    class _FakeEmbeddingCreator:
        def execute(self, document_id: str, text: str, metadata: dict | None = None):
            events.append("embeddings_created")
            return [_chunk(0, text, "Manual B")]

    class _OkProfileGenerator:
        def generate(self, *, filename: str, chunks: list):
            events.append("profile_generated")
            return {
                "schema_version": 1,
                "official_title": "Manual B",
                "document_type": "manual",
                "executive_summary": "Manual operativo sintético.",
                "key_attributes": {"Plazo": "20 días"},
                "main_sections": ["Manual B"],
            }

    writer = _FakeWriter()
    uc = IngestExistingDocument(
        document_reader=_FakeReader(),
        document_writer=writer,
        path_resolver=_FakePathResolver(),
        content_extractor=_FakeExtractor(),
        embedding_creator=_FakeEmbeddingCreator(),
        profile_generator=_OkProfileGenerator(),
    )
    uc.execute("doc-b")
    # Profile generation & persistence MUST happen strictly AFTER tx_commit!
    assert events == ["tx_begin", "embeddings_created", "tx_commit", "profile_generated", "profile_update"]
    assert len(writer.saved_profiles) == 1
    assert writer.saved_profiles[0][0] == "doc-b"

    # Now verify fail-open when profile generator raises an unexpected error: indexing still succeeds and saved_profiles is untouched!
    class _CrashingProfileGenerator:
        def generate(self, *, filename: str, chunks: list):
            raise RuntimeError("Simulated provider outage")

    events.clear()
    writer_fail = _FakeWriter()
    uc_fail = IngestExistingDocument(
        document_reader=_FakeReader(),
        document_writer=writer_fail,
        path_resolver=_FakePathResolver(),
        content_extractor=_FakeExtractor(),
        embedding_creator=_FakeEmbeddingCreator(),
        profile_generator=_CrashingProfileGenerator(),
    )
    uc_fail.execute("doc-b")
    assert events == ["tx_begin", "embeddings_created", "tx_commit"]
    assert writer_fail.saved_profiles == []


def test_gpt_oss_model_sends_low_reasoning_effort_and_enlarged_token_budget():
    payloads: list[dict] = []

    def fake_urlopen(req, timeout=0):
        payloads.append(json.loads(req.data.decode("utf-8")))
        return _FakeHTTPResponse(
            {
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "official_title": "Manual Técnico D",
                                    "document_type": "manual",
                                    "executive_summary": "Resumen sintético de prueba.",
                                    "key_attributes": {"Vigencia": "18 meses"},
                                    "main_sections": ["1. Alcance"],
                                }
                            )
                        }
                    }
                ]
            }
        )

    chunks = [_chunk(0, "Vigencia: 18 meses para equipos críticos.", "1. Alcance")]

    # 1. Default budget (2_400) + gpt-oss model includes reasoning_effort="low".
    gen_gpt_oss = GroqDocumentProfileGenerator(
        api_key="synthetic-key",
        model="openai/gpt-oss-120b",
        urlopen_fn=fake_urlopen,
        sleep_fn=lambda _: None,
    )
    assert gen_gpt_oss.generate(filename="Documento_A.md", chunks=chunks) is not None
    assert payloads[0]["max_completion_tokens"] == 2_400
    assert payloads[0]["reasoning_effort"] == "low"
    assert payloads[0]["response_format"] == {"type": "json_object"}

    # 2. Enlarged cap allows up to 4_096 and caps values above 4_096; non-gpt-oss omits reasoning_effort.
    gen_other = GroqDocumentProfileGenerator(
        api_key="synthetic-key",
        model="fixture-model",
        max_completion_tokens=9_999,
        urlopen_fn=fake_urlopen,
        sleep_fn=lambda _: None,
    )
    assert gen_other.generate(filename="Manual_B.md", chunks=chunks) is not None
    assert payloads[1]["max_completion_tokens"] == 4_096
    assert "reasoning_effort" not in payloads[1]


def test_http_400_retries_once_without_response_format_and_reasoning_effort_and_logs_sanitized_reason(caplog):
    sent_payloads: list[dict] = []
    fenced_fallback = """```json
    {
      "official_title": "Especificación Densa",
      "document_type": "especificación",
      "executive_summary": "Define condiciones técnicas y plazos máximos.",
      "key_attributes": {"Plazo": "30 días", "Cobertura": "Nacional"},
      "main_sections": ["1. Condiciones"]
    }
    ```"""

    def fake_urlopen(req, timeout=0):
        body = json.loads(req.data.decode("utf-8"))
        sent_payloads.append(body)
        if len(sent_payloads) == 1:
            err_payload = json.dumps(
                {
                    "error": {
                        "code": "json_validate_failed",
                        "type": "invalid_request_error",
                        "message": "Failed to generate JSON with Bearer gsk_secret_token_1234567890 " + ("x" * 260),
                        "failed_generation": "PRIVATE_DOC_EXCERPT_MUST_NOT_APPEAR",
                    }
                }
            ).encode("utf-8")
            raise urllib_error.HTTPError(
                url=req.full_url,
                code=400,
                msg="Bad Request",
                hdrs={},
                fp=io.BytesIO(err_payload),
            )
        return _FakeHTTPResponse({"choices": [{"message": {"content": fenced_fallback}}]})

    gen = GroqDocumentProfileGenerator(
        api_key="synthetic-key",
        model="openai/gpt-oss-120b",
        urlopen_fn=fake_urlopen,
        sleep_fn=lambda _: None,
    )
    with caplog.at_level("WARNING"):
        profile = gen.generate(
            filename="Procedimiento_C.md",
            chunks=[_chunk(0, "Plazo: 30 días. Cobertura: Nacional.", "1. Condiciones")],
        )

    assert len(sent_payloads) == 2
    # First attempt: strict JSON + low reasoning_effort.
    assert sent_payloads[0]["response_format"] == {"type": "json_object"}
    assert sent_payloads[0]["reasoning_effort"] == "low"
    # Fallback attempt: omits both response_format and reasoning_effort.
    assert "response_format" not in sent_payloads[1]
    assert "reasoning_effort" not in sent_payloads[1]
    assert profile is not None
    assert profile["official_title"] == "Especificación Densa"
    assert profile["key_attributes"] == {"Plazo": "30 días", "Cobertura": "Nacional"}

    # Warning log must include actionable code, redact secrets, exclude failed_generation, and stay bounded.
    warning_text = " ".join(record.getMessage() for record in caplog.records)
    assert "json_validate_failed" in warning_text
    assert "gsk_secret_token_1234567890" not in warning_text
    assert "PRIVATE_DOC_EXCERPT_MUST_NOT_APPEAR" not in warning_text

    # If the fallback also fails with HTTP 400, stop cleanly (fail-open, max 2 requests total).
    double_400_calls = 0

    def always_400(req, timeout=0):
        nonlocal double_400_calls
        double_400_calls += 1
        raise urllib_error.HTTPError(
            url=req.full_url,
            code=400,
            msg="Bad Request",
            hdrs={},
            fp=io.BytesIO(b'{"error":{"code":"invalid_request","message":"Malformed request"}}'),
        )

    gen_double = GroqDocumentProfileGenerator(
        api_key="synthetic-key",
        model="openai/gpt-oss-120b",
        urlopen_fn=always_400,
        sleep_fn=lambda _: None,
    )
    assert gen_double.generate(
        filename="Procedimiento_C.md",
        chunks=[_chunk(0, "Plazo: 30 días.", "1. Condiciones")],
    ) is None
    assert double_400_calls == 2
