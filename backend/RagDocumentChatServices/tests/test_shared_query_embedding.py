import builtins
import io
import json
import sys
from types import SimpleNamespace
from unittest.mock import patch
from urllib.error import HTTPError, URLError

import pytest

from app.infrastructure.ai.embedding_provider_remote import RemoteQueryEmbeddingProvider
from app.interfaces.api.v1.dependencies import build_embedding_provider
from app.shared.errors import ExternalServiceError


class _FakeHttpResponse:
    def __init__(self, payload: object) -> None:
        self._raw = json.dumps(payload).encode("utf-8")

    def read(self) -> bytes:
        return self._raw

    def __enter__(self):
        return self

    def __exit__(self, exc_type, exc, tb):
        return False


def test_build_embedding_provider_shared_mode_never_imports_sentence_transformers_or_local_provider() -> None:
    settings = SimpleNamespace(
        shared_embedding_service_url="  http://rag-document-embedding-service:8000/  ",
        shared_embedding_internal_token="  synthetic-secret-token  ",
        shared_embedding_timeout_seconds=7.5,
    )
    real_import = builtins.__import__
    blocked_imports: list[str] = []

    def guarded_import(name, globals=None, locals=None, fromlist=(), level=0):
        if name == "sentence_transformers" or name.startswith("sentence_transformers."):
            blocked_imports.append(name)
            raise AssertionError("sentence_transformers must not be imported in shared mode")
        if name.endswith("embedding_provider_local"):
            blocked_imports.append(name)
            raise AssertionError("LocalEmbeddingProvider must not be imported in shared mode")
        return real_import(name, globals, locals, fromlist, level)

    captured_request: dict[str, object] = {}

    def fake_urlopen(request, timeout=None):
        captured_request["url"] = request.full_url
        captured_request["token"] = request.get_header("X-internal-service-token")
        captured_request["body"] = json.loads(request.data.decode("utf-8"))
        captured_request["timeout"] = timeout
        return _FakeHttpResponse({"embedding": [0.5, 0.5, 0.5], "dimensions": 3, "model": "e5"})

    with (
        patch.dict(sys.modules, {}, clear=False),
        patch("builtins.__import__", side_effect=guarded_import),
        patch("app.infrastructure.ai.embedding_provider_remote.urlopen", side_effect=fake_urlopen),
    ):
        sys.modules.pop("sentence_transformers", None)
        sys.modules.pop("app.infrastructure.ai.embedding_provider_local", None)
        provider = build_embedding_provider(settings)
        assert isinstance(provider, RemoteQueryEmbeddingProvider)
        vector = provider.embed_text("consulta sobre vigencia")

    assert vector == [0.5, 0.5, 0.5]
    assert blocked_imports == []
    assert "sentence_transformers" not in sys.modules
    assert "app.infrastructure.ai.embedding_provider_local" not in sys.modules
    assert captured_request == {
        "url": "http://rag-document-embedding-service:8000/api/v1/internal/embed-query",
        "token": "synthetic-secret-token",
        "body": {"text": "consulta sobre vigencia"},
        "timeout": 7.5,
    }


def test_build_embedding_provider_fails_fast_when_url_set_without_token() -> None:
    settings = SimpleNamespace(
        shared_embedding_service_url="http://rag-document-embedding-service:8000",
        shared_embedding_internal_token="   ",
        shared_embedding_timeout_seconds=10.0,
    )
    with pytest.raises(ExternalServiceError, match="SHARED_EMBEDDING_INTERNAL_TOKEN"):
        build_embedding_provider(settings)


@pytest.mark.parametrize("bad_url", ["file:///etc/passwd", "ftp://embedding:8000", "http://", "not-a-url"])
def test_remote_provider_rejects_non_http_schemes(bad_url: str) -> None:
    with pytest.raises(ExternalServiceError, match="http:// o https://"):
        RemoteQueryEmbeddingProvider(base_url=bad_url, internal_token="synthetic-token")


def test_remote_provider_embed_batch_empty_makes_no_http_calls_and_non_empty_preserves_order() -> None:
    provider = RemoteQueryEmbeddingProvider(
        base_url="http://rag-document-embedding-service:8000",
        internal_token="synthetic-token",
    )
    calls: list[str] = []

    def fake_urlopen(request, timeout=None):
        text = json.loads(request.data.decode("utf-8"))["text"]
        calls.append(text)
        return _FakeHttpResponse({"embedding": [float(len(text)), 1.0]})

    with patch("app.infrastructure.ai.embedding_provider_remote.urlopen", side_effect=fake_urlopen):
        assert provider.embed_batch([]) == []
        assert calls == []
        vectors = provider.embed_batch(["uno", "cuatro"])

    assert calls == ["uno", "cuatro"]
    assert vectors == [[3.0, 1.0], [6.0, 1.0]]


def test_remote_provider_translates_timeout_http_error_and_invalid_payload_to_external_service_error() -> None:
    provider = RemoteQueryEmbeddingProvider(
        base_url="http://rag-document-embedding-service:8000",
        internal_token="synthetic-token",
        timeout_seconds=2.0,
    )

    with patch("app.infrastructure.ai.embedding_provider_remote.urlopen", side_effect=TimeoutError("timed out")):
        with pytest.raises(ExternalServiceError):
            provider.embed_text("consulta")

    with patch("app.infrastructure.ai.embedding_provider_remote.urlopen", side_effect=URLError("unreachable")):
        with pytest.raises(ExternalServiceError):
            provider.embed_text("consulta")

    http_err = HTTPError(
        url="http://rag-document-embedding-service:8000/api/v1/internal/embed-query",
        code=403,
        msg="Forbidden",
        hdrs=None,
        fp=io.BytesIO(b""),
    )
    with patch("app.infrastructure.ai.embedding_provider_remote.urlopen", side_effect=http_err):
        with pytest.raises(ExternalServiceError, match="HTTP 403"):
            provider.embed_text("consulta")

    for bad_payload in ({}, {"embedding": []}, {"embedding": [True, False]}, {"embedding": ["x"]}):
        with patch(
            "app.infrastructure.ai.embedding_provider_remote.urlopen",
            return_value=_FakeHttpResponse(bad_payload),
        ):
            with pytest.raises(ExternalServiceError, match="vector inválido"):
                provider.embed_text("consulta")


def test_build_embedding_provider_falls_back_to_local_when_shared_url_is_empty() -> None:
    settings = SimpleNamespace(
        shared_embedding_service_url="",
        shared_embedding_internal_token="",
        shared_embedding_timeout_seconds=10.0,
    )
    provider = build_embedding_provider(settings)
    assert provider.__class__.__name__ == "LocalEmbeddingProvider"
