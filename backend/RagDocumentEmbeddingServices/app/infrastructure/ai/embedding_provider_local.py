from os import environ
import threading
from typing import Any

from app.shared.errors import ExternalServiceError

MODEL_NAME = "intfloat/multilingual-e5-small"

_model_lock = threading.Lock()
_cached_model: Any | None = None


def _load_model():
    global _cached_model
    if _cached_model is not None:
        return _cached_model
    with _model_lock:
        if _cached_model is None:
            from sentence_transformers import SentenceTransformer

            _cached_model = SentenceTransformer(
                environ.get("E5_MODEL_DIR", "/opt/e5-model"),
                device="cpu",
                local_files_only=True,
                model_kwargs={"use_safetensors": True},
            )
    return _cached_model


class LocalEmbeddingProvider:
    def embed_text(self, text: str) -> list[float]:
        return self.embed_batch([text])[0]

    def embed_query(self, text: str) -> list[float]:
        clean = (text or "").strip()
        if not clean:
            raise ValueError("Query text must not be empty.")
        try:
            vectors = _load_model().encode(
                [f"query: {clean}"],
                normalize_embeddings=True,
            )
            return vectors.tolist()[0]
        except (OSError, RuntimeError, ValueError) as exc:
            raise ExternalServiceError("No se pudo generar el embedding de consulta local.") from exc

    def embed_batch(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        try:
            vectors = _load_model().encode(
                [f"passage: {text}" for text in texts],
                normalize_embeddings=True,
            )
            return vectors.tolist()
        except (OSError, RuntimeError, ValueError) as exc:
            raise ExternalServiceError("No se pudieron generar los embeddings locales.") from exc
