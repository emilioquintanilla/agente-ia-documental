"""Internal service-to-service routes for shared E5 query embeddings."""

from __future__ import annotations

import hmac
from fastapi import APIRouter, Depends, Header, HTTPException, status
from pydantic import BaseModel, Field

from app.config.settings import Settings, get_settings
from app.infrastructure.ai.embedding_provider_local import MODEL_NAME

router = APIRouter()


class EmbedQueryRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=8192)


class EmbedQueryResponse(BaseModel):
    embedding: list[float]
    dimensions: int
    model: str


def get_internal_embedding_provider():
    from app.infrastructure.ai.embedding_provider_local import LocalEmbeddingProvider

    return LocalEmbeddingProvider()


@router.post("/embed-query", response_model=EmbedQueryResponse)
def embed_query(
    payload: EmbedQueryRequest,
    x_internal_service_token: str | None = Header(default=None, alias="X-Internal-Service-Token"),
    settings: Settings = Depends(get_settings),
    provider=Depends(get_internal_embedding_provider),
) -> EmbedQueryResponse:
    expected = settings.embedding_internal_token.strip()
    if not expected:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Shared query embedding endpoint is not configured.",
        )
    provided = (x_internal_service_token or "").strip()
    if not provided or not hmac.compare_digest(provided, expected):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid or missing internal service token.",
        )
    clean_text = payload.text.strip()
    if not clean_text:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            detail="Query text must not be empty.",
        )
    vector = provider.embed_query(clean_text)
    return EmbedQueryResponse(embedding=vector, dimensions=len(vector), model=MODEL_NAME)
