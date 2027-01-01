from fastapi import Depends, HTTPException, status
from sqlalchemy.orm import Session

from app.application.chat.use_cases.ask_document_chat import AskDocumentChat
from app.application.embeddings.use_cases.search_similar_chunks import SearchSimilarChunks
from app.application.embeddings.ports.embedding_provider import EmbeddingProvider
from app.config.database import get_session
from app.config.security import is_superadmin_user, require_authenticated_user
from app.config.settings import Settings, get_settings
from app.infrastructure.ai.embedding_provider_remote import RemoteQueryEmbeddingProvider
from app.infrastructure.ai.groq_config_resolver import EffectiveGroqConfig, get_groq_config_resolver
from app.infrastructure.ai.llm_provider_factory import LLMProviderConfig, build_llm_provider as build_provider_from_config
from app.infrastructure.ai.llm_provider_groq import GroqLLMProvider
from app.infrastructure.database.repositories.chat_history_repository_pg import ChatHistoryRepositoryPg
from app.infrastructure.database.repositories.vector_repository_pgvector import VectorRepositoryPgVector


def build_embedding_provider(settings: Settings | None = None) -> EmbeddingProvider:
    effective_settings = settings if settings is not None else get_settings()
    shared_url = (effective_settings.shared_embedding_service_url or "").strip()
    if shared_url:
        return RemoteQueryEmbeddingProvider(
            base_url=shared_url,
            internal_token=effective_settings.shared_embedding_internal_token,
            timeout_seconds=effective_settings.shared_embedding_timeout_seconds,
        )
    from app.infrastructure.ai.embedding_provider_local import LocalEmbeddingProvider

    return LocalEmbeddingProvider()


def build_llm_provider(
    settings: Settings,
    effective: EffectiveGroqConfig | LLMProviderConfig | None = None,
) -> GroqLLMProvider:
    if isinstance(effective, LLMProviderConfig):
        return build_provider_from_config(effective)
    if effective is not None:
        return GroqLLMProvider(
            api_key=effective.api_key,
            model=effective.model,
            max_tokens=effective.max_tokens,
            temperature=effective.temperature,
            timeout_seconds=effective.timeout_seconds,
        )
    return GroqLLMProvider(
        api_key=settings.groq_api_key,
        model=settings.groq_chat_model,
        max_tokens=settings.chat_completion_max_tokens,
        temperature=settings.chat_completion_temperature,
        timeout_seconds=settings.chat_completion_timeout_seconds,
    )


def get_ask_document_chat(
    session: Session = Depends(get_session),
    settings: Settings = Depends(get_settings),
    current_user: dict = Depends(require_authenticated_user),
) -> AskDocumentChat:
    active_perms = current_user.get("active_permissions") or []
    if not (is_superadmin_user(current_user) or "*" in active_perms or "use_chat" in active_perms):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="No tienes permisos para usar el chat conversacional.",
        )

    embedding_provider = build_embedding_provider(settings)
    vector_repository = VectorRepositoryPgVector(session, current_user=current_user)
    search_similar_chunks = SearchSimilarChunks(
        embedding_provider=embedding_provider,
        vector_repository=vector_repository,
        limit=settings.vector_search_limit,
        min_score=settings.min_similarity_score,
    )
    tenant_id = current_user.get("active_tenant_id")
    active_provider_config = get_groq_config_resolver().resolve_active_provider(session, settings, tenant_id)
    return AskDocumentChat(
        search_similar_chunks=search_similar_chunks,
        llm_provider=build_llm_provider(settings, effective=active_provider_config),
        chat_history_repository=ChatHistoryRepositoryPg(session, current_user=current_user),
        min_similarity_score=settings.min_similarity_score,
    )
