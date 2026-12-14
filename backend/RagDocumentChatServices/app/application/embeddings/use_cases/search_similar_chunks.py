from app.application.embeddings.ports.embedding_provider import EmbeddingProvider
from app.application.embeddings.ports.vector_repository import VectorRepository
from app.domain.embeddings import SearchResult


class SearchSimilarChunks:
    def __init__(
        self,
        embedding_provider: EmbeddingProvider,
        vector_repository: VectorRepository,
        limit: int,
        min_score: float = 0.0,
    ) -> None:
        self._embedding_provider = embedding_provider
        self._vector_repository = vector_repository
        self._limit = limit
        self._min_score = min_score

    def _call_search_similar(
        self,
        *,
        query_vector: list[float],
        limit: int,
        document_ids: list[str] | None,
        query_text: str,
        per_doc_limit: int | None = None,
    ) -> list[SearchResult]:
        if per_doc_limit is not None:
            try:
                return self._vector_repository.search_similar(
                    query_vector=query_vector,
                    limit=limit,
                    min_score=self._min_score,
                    document_ids=document_ids,
                    query_text=query_text,
                    per_doc_limit=per_doc_limit,
                )
            except TypeError:
                pass
        return self._vector_repository.search_similar(
            query_vector=query_vector,
            limit=limit,
            min_score=self._min_score,
            document_ids=document_ids,
            query_text=query_text,
        )

    def execute(
        self,
        question: str,
        document_ids: list[str] | None = None,
        per_doc_limit: int | None = None,
    ) -> list[SearchResult]:
        query_vector = self._embedding_provider.embed_text(question)
        unique_doc_ids = list(dict.fromkeys(doc_id for doc_id in (document_ids or []) if doc_id))

        if len(unique_doc_ids) == 1:
            effective_limit = (
                max(1, per_doc_limit)
                if isinstance(per_doc_limit, int) and per_doc_limit > 0
                else self._limit
            )
            return self._call_search_similar(
                query_vector=query_vector,
                limit=effective_limit,
                document_ids=unique_doc_ids,
                query_text=question,
            )

        # Both explicit multi-document scope (>=2 docs) and global scope ("Todos los documentos")
        # execute in ONE single SQL window-partitioned query (ROW_NUMBER() OVER (PARTITION BY document_id))
        # so a single long file cannot starve other relevant documents and 50+ doc libraries incur zero N+1 loops.
        resolved_per_doc = (
            max(1, per_doc_limit)
            if isinstance(per_doc_limit, int) and per_doc_limit > 0
            else max(3, min(self._limit, 4))
        )
        effective_limit = max(
            self._limit * 3,
            len(unique_doc_ids) * resolved_per_doc,
            16,
        )
        return self._call_search_similar(
            query_vector=query_vector,
            limit=effective_limit,
            document_ids=unique_doc_ids or None,
            query_text=question,
            per_doc_limit=resolved_per_doc,
        )

    def execute_batch(
        self,
        queries: list[str],
        document_ids: list[str] | None = None,
        per_query_limit: int = 3,
    ) -> list[list[SearchResult]]:
        """Embeds multiple subtopic queries in a single CPU batch and searches each within authorized scope."""
        cleaned_queries = [q.strip() for q in queries if isinstance(q, str) and q.strip()]
        if not cleaned_queries:
            return []

        unique_doc_ids = list(dict.fromkeys(doc_id for doc_id in (document_ids or []) if doc_id))
        batch_embedder = getattr(self._embedding_provider, "embed_batch", None)
        if callable(batch_embedder):
            vectors = batch_embedder(cleaned_queries)
        else:
            vectors = [self._embedding_provider.embed_text(q) for q in cleaned_queries]

        per_doc_cap = max(1, per_query_limit)
        use_partition = len(unique_doc_ids) != 1
        total_limit = max(per_doc_cap * max(len(unique_doc_ids), 4), per_doc_cap) if use_partition else per_doc_cap
        grouped_results: list[list[SearchResult]] = []
        for query_text, query_vector in zip(cleaned_queries, vectors, strict=False):
            hits = self._call_search_similar(
                query_vector=query_vector,
                limit=total_limit,
                document_ids=unique_doc_ids or None,
                query_text=query_text,
                per_doc_limit=per_doc_cap if use_partition else None,
            )
            grouped_results.append(hits)
        return grouped_results

    def get_document_context(
        self,
        document_ids: list[str],
        limit_per_document: int = 16,
    ) -> list[SearchResult]:
        return self._vector_repository.get_document_chunks(
            document_ids=document_ids,
            limit_per_document=limit_per_document,
        )

    def get_adjacent_chunks(
        self,
        document_id: str,
        chunk_indices: list[int],
    ) -> list[SearchResult]:
        fetcher = getattr(self._vector_repository, "get_adjacent_chunks", None)
        if not callable(fetcher):
            return []
        return fetcher(document_id=document_id, chunk_indices=chunk_indices)

    def list_authorized_documents(self, limit: int = 24) -> list[tuple[str, str]]:
        lister = getattr(self._vector_repository, "list_authorized_documents", None)
        if not callable(lister):
            return []
        return lister(limit=limit)

    def get_structured_chunks(
        self,
        document_ids: list[str],
        limit_per_document: int = 6,
        query_text: str | None = None,
    ) -> list[SearchResult]:
        fetcher = getattr(self._vector_repository, "get_structured_chunks", None)
        if not callable(fetcher):
            return []
        try:
            return fetcher(
                document_ids=document_ids,
                limit_per_document=limit_per_document,
                query_text=query_text,
            )
        except TypeError:
            return fetcher(document_ids=document_ids, limit_per_document=limit_per_document)

    def get_document_profiles(
        self,
        document_ids: list[str] | None = None,
        limit: int = 24,
    ) -> list:
        fetcher = getattr(self._vector_repository, "get_document_profiles", None)
        if not callable(fetcher):
            return []
        return fetcher(document_ids=document_ids, limit=limit)

    def get_lifecycle_warnings(
        self,
        document_ids: list[str] | None,
    ) -> list[dict]:
        unique_ids = list(dict.fromkeys(doc_id for doc_id in (document_ids or []) if doc_id))
        if not unique_ids:
            return []
        fetcher = getattr(self._vector_repository, "get_lifecycle_warnings", None)
        if not callable(fetcher):
            return []
        return fetcher(document_ids=unique_ids)
