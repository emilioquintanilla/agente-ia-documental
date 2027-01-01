"""HTTP client for shared query embeddings served by RagDocumentEmbeddingServices."""

from __future__ import annotations

import json
from urllib.error import HTTPError, URLError
from urllib.parse import urlsplit
from urllib.request import Request, urlopen

from app.shared.errors import ExternalServiceError


class RemoteQueryEmbeddingProvider:
    def __init__(
        self,
        base_url: str,
        internal_token: str,
        timeout_seconds: float = 10.0,
    ) -> None:
        clean_url = (base_url or "").strip().rstrip("/")
        clean_token = (internal_token or "").strip()

        parsed = urlsplit(clean_url)
        if parsed.scheme not in {"http", "https"} or not parsed.netloc:
            raise ExternalServiceError(
                "SHARED_EMBEDDING_SERVICE_URL debe usar un esquema http:// o https:// válido."
            )
        if not clean_token:
            raise ExternalServiceError(
                "SHARED_EMBEDDING_INTERNAL_TOKEN es obligatorio cuando SHARED_EMBEDDING_SERVICE_URL está configurado."
            )
        if timeout_seconds <= 0:
            raise ExternalServiceError("SHARED_EMBEDDING_TIMEOUT_SECONDS debe ser mayor que cero.")

        self._endpoint = f"{clean_url}/api/v1/internal/embed-query"
        self._internal_token = clean_token
        self._timeout_seconds = float(timeout_seconds)

    def embed_text(self, text: str) -> list[float]:
        clean_text = (text or "").strip()
        if not clean_text:
            raise ExternalServiceError("No se puede generar un embedding de consulta vacío.")

        body = json.dumps({"text": clean_text}).encode("utf-8")
        request = Request(
            self._endpoint,
            data=body,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "Accept": "application/json",
                "X-Internal-Service-Token": self._internal_token,
            },
        )
        try:
            with urlopen(request, timeout=self._timeout_seconds) as response:  # noqa: S310 - scheme validated above
                raw = response.read().decode("utf-8")
        except HTTPError as exc:
            raise ExternalServiceError(
                f"El servicio compartido de embeddings rechazó la solicitud (HTTP {exc.code})."
            ) from exc
        except (URLError, TimeoutError, OSError) as exc:
            raise ExternalServiceError(
                "No se pudo contactar al servicio compartido de embeddings."
            ) from exc

        try:
            payload = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise ExternalServiceError(
                "El servicio compartido de embeddings devolvió una respuesta JSON inválida."
            ) from exc

        if not isinstance(payload, dict):
            raise ExternalServiceError(
                "El servicio compartido de embeddings devolvió un formato inesperado."
            )
        vector = payload.get("embedding")
        if (
            not isinstance(vector, list)
            or not vector
            or not all(isinstance(v, (int, float)) and not isinstance(v, bool) for v in vector)
        ):
            raise ExternalServiceError(
                "El servicio compartido de embeddings devolvió un vector inválido."
            )
        return [float(v) for v in vector]

    def embed_batch(self, texts: list[str]) -> list[list[float]]:
        if not texts:
            return []
        return [self.embed_text(text) for text in texts]
