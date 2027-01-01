from functools import lru_cache

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict

from app.shared.constants import MAX_CONTEXT_CHUNKS


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_env: str = "local"
    app_name: str = "rag-document-chat-service"
    log_level: str = "INFO"
    cors_origins: list[str] = Field(
        default_factory=lambda: ["http://localhost:3000", "http://127.0.0.1:3000"],
    )

    database_url: str

    groq_api_key: str = ""
    groq_chat_model: str = "openai/gpt-oss-20b"

    secrets_encryption_key: str = ""
    secrets_key_id: str = "v1"
    secrets_previous_keys: str = ""
    provider_config_cache_ttl_seconds: int = 45

    chat_completion_max_tokens: int = 3000
    chat_completion_temperature: float = 0.3
    chat_completion_timeout_seconds: int = 60

    document_storage_base_path: str = "./documents"
    max_chunk_size: int = 1200
    chunk_overlap: int = 160
    vector_search_limit: int = Field(default=5, ge=1, le=MAX_CONTEXT_CHUNKS)
    min_similarity_score: float = Field(default=0.35, ge=0.0, le=1.0)

    db_pool_min_size: int = 1
    db_pool_max_size: int = 10
    db_timeout_seconds: int = 30

    auth_jwt_public_key_path: str = "../AuthServices/public.pem"
    auth_jwt_algorithm: str = "RS256"
    auth_identity_url: str = "http://127.0.0.1:8001/api/users/me/"

    shared_embedding_service_url: str = ""
    shared_embedding_internal_token: str = ""
    shared_embedding_timeout_seconds: float = Field(default=10.0, gt=0)


@lru_cache
def get_settings() -> Settings:
    return Settings()
