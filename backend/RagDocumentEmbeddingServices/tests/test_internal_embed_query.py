from types import SimpleNamespace
from unittest.mock import patch

from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.config.settings import get_settings
from app.infrastructure.ai.embedding_provider_local import LocalEmbeddingProvider, MODEL_NAME
from app.interfaces.api.v1.routes.internal_routes import get_internal_embedding_provider, router


class _FakeEmbeddingProvider:
    def __init__(self) -> None:
        self.calls: list[str] = []

    def embed_query(self, text: str) -> list[float]:
        self.calls.append(text)
        return [0.25] * 384


def _build_client(token: str = ""):
    app = FastAPI()
    app.include_router(router, prefix="/api/v1/internal")
    fake_provider = _FakeEmbeddingProvider()
    app.dependency_overrides[get_settings] = lambda: SimpleNamespace(embedding_internal_token=token)
    app.dependency_overrides[get_internal_embedding_provider] = lambda: fake_provider
    return TestClient(app), fake_provider


def test_internal_embed_query_fails_closed_when_token_is_not_configured() -> None:
    client, provider = _build_client(token="")
    response = client.post("/api/v1/internal/embed-query", json={"text": "politica de vigencia"})
    assert response.status_code == 503
    assert provider.calls == []


def test_internal_embed_query_rejects_missing_or_wrong_token() -> None:
    client, provider = _build_client(token="synthetic-internal-token")
    missing = client.post("/api/v1/internal/embed-query", json={"text": "consulta"})
    assert missing.status_code == 403

    wrong = client.post(
        "/api/v1/internal/embed-query",
        json={"text": "consulta"},
        headers={"X-Internal-Service-Token": "wrong-token"},
    )
    assert wrong.status_code == 403
    assert provider.calls == []


def test_internal_embed_query_returns_384_vector_with_valid_token() -> None:
    client, provider = _build_client(token="  synthetic-internal-token  ")
    response = client.post(
        "/api/v1/internal/embed-query",
        json={"text": "  plazo de entrega  "},
        headers={"X-Internal-Service-Token": "  synthetic-internal-token  "},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["dimensions"] == 384
    assert body["model"] == MODEL_NAME
    assert len(body["embedding"]) == 384
    assert provider.calls == ["plazo de entrega"]


def test_internal_embed_query_rejects_blank_or_oversized_text() -> None:
    client, provider = _build_client(token="synthetic-internal-token")
    headers = {"X-Internal-Service-Token": "synthetic-internal-token"}

    blank = client.post("/api/v1/internal/embed-query", json={"text": "   "}, headers=headers)
    assert blank.status_code == 422

    oversized = client.post("/api/v1/internal/embed-query", json={"text": "a" * 8193}, headers=headers)
    assert oversized.status_code == 422
    assert provider.calls == []


def test_local_embedding_provider_embed_query_uses_e5_query_prefix_and_l2_normalization() -> None:
    captured: dict[str, object] = {}

    class _FakeArray:
        def tolist(self) -> list[list[float]]:
            return [[0.6, 0.8]]

    class _FakeModel:
        def encode(self, texts: list[str], normalize_embeddings: bool = False):
            captured["texts"] = texts
            captured["normalize_embeddings"] = normalize_embeddings
            return _FakeArray()

    with patch("app.infrastructure.ai.embedding_provider_local._load_model", return_value=_FakeModel()):
        vector = LocalEmbeddingProvider().embed_query("  resumen anual  ")

    assert vector == [0.6, 0.8]
    assert captured["texts"] == ["query: resumen anual"]
    assert captured["normalize_embeddings"] is True
