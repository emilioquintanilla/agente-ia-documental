from typing import Protocol

from app.domain.embeddings import DocumentProfileRecord, SearchResult


class VectorRepository(Protocol):
    def search_similar(
        self,
        query_vector: list[float],
        limit: int,
        min_score: float = 0.0,
        document_ids: list[str] | None = None,
        query_text: str | None = None,
        per_doc_limit: int | None = None,
    ) -> list[SearchResult]:
        ...

    def get_document_chunks(
        self,
        document_ids: list[str],
        limit_per_document: int,
    ) -> list[SearchResult]:
        ...

    def get_adjacent_chunks(
        self,
        document_id: str,
        chunk_indices: list[int],
    ) -> list[SearchResult]:
        ...

    def list_authorized_documents(
        self,
        limit: int = 24,
    ) -> list[tuple[str, str]]:
        ...

    def get_structured_chunks(
        self,
        document_ids: list[str],
        limit_per_document: int = 6,
        query_text: str | None = None,
    ) -> list[SearchResult]:
        ...

    def get_document_profiles(
        self,
        document_ids: list[str] | None = None,
        limit: int = 24,
    ) -> list[DocumentProfileRecord]:
        ...
