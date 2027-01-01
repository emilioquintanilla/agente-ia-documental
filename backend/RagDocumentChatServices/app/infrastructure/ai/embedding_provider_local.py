from os import environ
import threading
from typing import Any

from app.shared.errors import ExternalServiceError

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

    def embed_batch(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        try:
            vectors = _load_model().encode(
                [f"query: {text}" for text in texts],
                normalize_embeddings=True,
            )
            return vectors.tolist()
        except (OSError, RuntimeError, ValueError) as exc:
            raise ExternalServiceError("No se pudieron generar los embeddings locales.") from exc
