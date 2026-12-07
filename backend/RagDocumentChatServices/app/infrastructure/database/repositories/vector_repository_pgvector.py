from dataclasses import replace

from sqlalchemy import bindparam, case, func, literal, or_, select
from sqlalchemy.orm import Session

from app.config.security import is_superadmin_user, tenant_ids_for_role, tenant_memberships, user_groups, user_id
from app.domain.embeddings import SearchResult
from app.infrastructure.database.models import DocumentAssignmentModel, DocumentEmbeddingModel, DocumentModel
from app.infrastructure.database.types import Vector

RRF_K = 60


def fuse_reciprocal_rank(
    vector_results: list[SearchResult],
    fts_results: list[SearchResult],
    limit: int,
    k: int = RRF_K,
) -> list[SearchResult]:
    """Combines vector and FTS rankings using Reciprocal Rank Fusion (RRF)."""
    if not fts_results:
        return vector_results[:limit]
    if not vector_results:
        return fts_results[:limit]

    rrf_scores: dict[str, float] = {}
    items: dict[str, SearchResult] = {}
    channels: dict[str, str] = {}
    fts_ranks: dict[str, float] = {}
    for rank, item in enumerate(vector_results, start=1):
        rrf_scores[item.chunk_id] = rrf_scores.get(item.chunk_id, 0.0) + 1.0 / (k + rank)
        items.setdefault(item.chunk_id, item)
        channels[item.chunk_id] = "vector"
    for rank, item in enumerate(fts_results, start=1):
        rrf_scores[item.chunk_id] = rrf_scores.get(item.chunk_id, 0.0) + 1.0 / (k + rank)
        items.setdefault(item.chunk_id, item)
        channels[item.chunk_id] = "hybrid" if item.chunk_id in channels else "fts"
        raw_fts = (item.metadata or {}).get("fts_rank")
        if isinstance(raw_fts, (int, float)):
            fts_ranks[item.chunk_id] = float(raw_fts)

    ordered_ids = sorted(rrf_scores, key=lambda cid: rrf_scores[cid], reverse=True)[:limit]
    fused: list[SearchResult] = []
    for cid in ordered_ids:
        meta = {
            **(items[cid].metadata or {}),
            "rrf_score": round(rrf_scores[cid], 6),
            "retrieval_channel": channels.get(cid, "vector"),
        }
        if cid in fts_ranks:
            meta["fts_rank"] = fts_ranks[cid]
        fused.append(replace(items[cid], metadata=meta))
    return fused


class VectorRepositoryPgVector:
    def __init__(self, session: Session, current_user: dict) -> None:
        self._session = session
        self._current_user = current_user

    def search_similar(
        self,
        query_vector: list[float],
        limit: int,
        min_score: float = 0.0,
        document_ids: list[str] | None = None,
        query_text: str | None = None,
    ) -> list[SearchResult]:
        candidate_limit = max(limit * 3, limit)
        query_vector_param = bindparam("query_vector", query_vector, type_=Vector(384))
        distance = DocumentEmbeddingModel.embedding.op("<=>")(query_vector_param)
        score = (literal(1.0) - distance).label("score")
        statement = self._session.query(
            DocumentEmbeddingModel.chunk_id,
            DocumentEmbeddingModel.document_id,
            DocumentEmbeddingModel.chunk_index,
            DocumentEmbeddingModel.chunk_content,
            DocumentEmbeddingModel.metadata_.label("chunk_metadata"),
            score,
        ).join(DocumentModel, DocumentEmbeddingModel.document_id == DocumentModel.document_id)
        statement = self._apply_access_filter(statement)
        if document_ids:
            statement = statement.filter(DocumentEmbeddingModel.document_id.in_(document_ids))
        vector_rows = statement.filter(score >= min_score).order_by(distance.asc()).limit(candidate_limit).all()
        vector_results = [
            SearchResult(
                document_id=str(row.document_id),
                chunk_id=str(row.chunk_id),
                chunk_index=row.chunk_index,
                content=row.chunk_content,
                score=float(row.score),
                filename=(row.chunk_metadata or {}).get("filename"),
                metadata={
                    **(row.chunk_metadata or {}),
                    "retrieval_channel": "vector",
                    "vector_score": float(row.score),
                },
            )
            for row in vector_rows
        ]

        clean_query = (query_text or "").strip()
        if not clean_query:
            return vector_results[:limit]

        ts_query = func.websearch_to_tsquery("spanish", clean_query)
        fts_rank = func.ts_rank_cd(DocumentEmbeddingModel.content_tsv, ts_query).label("fts_rank")
        fts_stmt = self._session.query(
            DocumentEmbeddingModel.chunk_id,
            DocumentEmbeddingModel.document_id,
            DocumentEmbeddingModel.chunk_index,
            DocumentEmbeddingModel.chunk_content,
            DocumentEmbeddingModel.metadata_.label("chunk_metadata"),
            fts_rank,
            score.label("vector_score"),
        ).join(DocumentModel, DocumentEmbeddingModel.document_id == DocumentModel.document_id)
        fts_stmt = self._apply_access_filter(fts_stmt)
        if document_ids:
            fts_stmt = fts_stmt.filter(DocumentEmbeddingModel.document_id.in_(document_ids))
        fts_rows = (
            fts_stmt.filter(DocumentEmbeddingModel.content_tsv.op("@@")(ts_query))
            .order_by(fts_rank.desc())
            .limit(candidate_limit)
            .all()
        )

        fts_results = [
            SearchResult(
                document_id=str(row.document_id),
                chunk_id=str(row.chunk_id),
                chunk_index=row.chunk_index,
                content=row.chunk_content,
                score=float(row.vector_score),
                filename=(row.chunk_metadata or {}).get("filename"),
                metadata={
                    **(row.chunk_metadata or {}),
                    "retrieval_channel": "fts",
                    "vector_score": float(row.vector_score),
                    "fts_rank": float(row.fts_rank),
                },
            )
            for row in fts_rows
        ]
        return fuse_reciprocal_rank(vector_results, fts_results, limit=limit)

    def get_document_chunks(
        self,
        document_ids: list[str],
        limit_per_document: int,
    ) -> list[SearchResult]:
        unique_ids = list(dict.fromkeys(document_ids))
        if not unique_ids:
            return []

        results: list[SearchResult] = []
        for document_id in unique_ids:
            statement = self._session.query(
                DocumentEmbeddingModel.chunk_id,
                DocumentEmbeddingModel.document_id,
                DocumentEmbeddingModel.chunk_index,
                DocumentEmbeddingModel.chunk_content,
                DocumentEmbeddingModel.metadata_.label("chunk_metadata"),
            ).join(DocumentModel, DocumentEmbeddingModel.document_id == DocumentModel.document_id)
            statement = self._apply_access_filter(statement)
            rows = (
                statement.filter(DocumentEmbeddingModel.document_id == document_id)
                .order_by(DocumentEmbeddingModel.chunk_index.asc())
                .limit(limit_per_document)
                .all()
            )
            results.extend(
                SearchResult(
                    document_id=str(row.document_id),
                    chunk_id=str(row.chunk_id),
                    chunk_index=row.chunk_index,
                    content=row.chunk_content,
                    score=1.0,
                    filename=(row.chunk_metadata or {}).get("filename"),
                    metadata=row.chunk_metadata or {},
                )
                for row in rows
            )
        # Interleave document positions so the prompt cap does not favor the first selected file.
        return sorted(results, key=lambda result: result.chunk_index)

    def get_adjacent_chunks(
        self,
        document_id: str,
        chunk_indices: list[int],
    ) -> list[SearchResult]:
        valid_indices = sorted({idx for idx in chunk_indices if isinstance(idx, int) and idx >= 0})
        if not document_id or not valid_indices:
            return []

        statement = self._session.query(
            DocumentEmbeddingModel.chunk_id,
            DocumentEmbeddingModel.document_id,
            DocumentEmbeddingModel.chunk_index,
            DocumentEmbeddingModel.chunk_content,
            DocumentEmbeddingModel.metadata_.label("chunk_metadata"),
        ).join(DocumentModel, DocumentEmbeddingModel.document_id == DocumentModel.document_id)
        statement = self._apply_access_filter(statement)
        rows = (
            statement.filter(
                DocumentEmbeddingModel.document_id == document_id,
                DocumentEmbeddingModel.chunk_index.in_(valid_indices),
            )
            .order_by(DocumentEmbeddingModel.chunk_index.asc())
            .all()
        )
        return [
            SearchResult(
                document_id=str(row.document_id),
                chunk_id=str(row.chunk_id),
                chunk_index=row.chunk_index,
                content=row.chunk_content,
                score=0.0,
                filename=(row.chunk_metadata or {}).get("filename"),
                metadata={**(row.chunk_metadata or {}), "retrieval_channel": "neighbor"},
            )
            for row in rows
        ]

    def list_authorized_documents(
        self,
        limit: int = 24,
    ) -> list[tuple[str, str]]:
        """Lists distinct indexed document_id and filename pairs accessible to the current user."""
        filename_expr = func.min(DocumentEmbeddingModel.metadata_["filename"].astext).label("filename")
        statement = self._session.query(
            DocumentEmbeddingModel.document_id,
            filename_expr,
        ).join(DocumentModel, DocumentEmbeddingModel.document_id == DocumentModel.document_id)
        statement = self._apply_access_filter(statement)
        rows = (
            statement.group_by(DocumentEmbeddingModel.document_id)
            .order_by(DocumentEmbeddingModel.document_id.asc())
            .limit(max(1, limit))
            .all()
        )
        return [(str(row.document_id), str(row.filename or "")) for row in rows]

    def get_key_fact_chunks(
        self,
        document_ids: list[str],
        limit_per_document: int = 6,
    ) -> list[SearchResult]:
        """Retrieves key-fact / technical-sheet chunks anywhere in authorized documents (scales past chunk 36)."""
        unique_ids = list(dict.fromkeys(doc_id for doc_id in document_ids if doc_id))
        if not unique_ids:
            return []

        ts_query = func.websearch_to_tsquery(
            "spanish",
            (
                '"datos clave" OR ficha OR requisitos OR condiciones OR duracion OR modalidad '
                "OR creditos OR ects OR rvoe OR titulacion OR plazo OR monto OR comienzo OR horario"
            ),
        )
        section_text = func.coalesce(DocumentEmbeddingModel.metadata_["section"].astext, "")
        section_match = or_(
            section_text.ilike("%datos clave%"),
            section_text.ilike("%ficha%"),
            section_text.ilike("%requisit%"),
            section_text.ilike("%condicion%"),
            section_text.ilike("%durac%"),
            section_text.ilike("%modalidad%"),
            section_text.ilike("%titulac%"),
            section_text.ilike("%credit%"),
            section_text.ilike("%plazo%"),
            section_text.ilike("%monto%"),
        )
        section_priority = case((section_match, 1), else_=0).label("section_priority")
        fts_rank = func.ts_rank_cd(DocumentEmbeddingModel.content_tsv, ts_query).label("fts_rank")

        results: list[SearchResult] = []
        per_doc_cap = max(1, limit_per_document)
        for document_id in unique_ids:
            statement = self._session.query(
                DocumentEmbeddingModel.chunk_id,
                DocumentEmbeddingModel.document_id,
                DocumentEmbeddingModel.chunk_index,
                DocumentEmbeddingModel.chunk_content,
                DocumentEmbeddingModel.metadata_.label("chunk_metadata"),
                section_priority,
                fts_rank,
            ).join(DocumentModel, DocumentEmbeddingModel.document_id == DocumentModel.document_id)
            statement = self._apply_access_filter(statement)
            rows = (
                statement.filter(
                    DocumentEmbeddingModel.document_id == document_id,
                    or_(section_match, DocumentEmbeddingModel.content_tsv.op("@@")(ts_query)),
                )
                .order_by(
                    section_priority.desc(),
                    fts_rank.desc(),
                    DocumentEmbeddingModel.chunk_index.asc(),
                )
                .limit(per_doc_cap)
                .all()
            )
            results.extend(
                SearchResult(
                    document_id=str(row.document_id),
                    chunk_id=str(row.chunk_id),
                    chunk_index=row.chunk_index,
                    content=row.chunk_content,
                    score=0.0,
                    filename=(row.chunk_metadata or {}).get("filename"),
                    metadata={
                        **(row.chunk_metadata or {}),
                        "retrieval_channel": "key_facts",
                        "fts_rank": float(row.fts_rank or 0.0),
                    },
                )
                for row in rows
            )
        return results

    def _apply_access_filter(self, statement):
        if is_superadmin_user(self._current_user):
            return statement

        current_user_id = user_id(self._current_user)
        assignment = DocumentAssignmentModel
        active_assignment = select(1).where(
            assignment.document_id == DocumentModel.document_id,
            assignment.status.not_in(("CANCELLED", "EXPIRED")),
            or_(
                assignment.assigned_to_user_id == current_user_id,
                assignment.assigned_by_user_id == current_user_id,
            ),
        ).exists()
        owner_id = func.coalesce(DocumentModel.owner_user_id, DocumentModel.metadata_["owner_user_id"].astext)
        tenant_id = func.coalesce(DocumentModel.tenant_id, DocumentModel.metadata_["tenant_id"].astext)
        clauses = [owner_id == current_user_id, active_assignment]
        admin_tenant_ids = tenant_ids_for_role(self._current_user, "TENANT_ADMIN")
        if admin_tenant_ids:
            clauses.append(tenant_id.in_(admin_tenant_ids))
        groups = user_groups(self._current_user)
        if groups:
            member_tenant_ids = [
                str(membership["tenant_id"])
                for membership in tenant_memberships(self._current_user)
                if membership.get("tenant_id")
            ]
            clauses.append(
                or_(tenant_id.is_(None), tenant_id.in_(member_tenant_ids))
                & or_(*(DocumentModel.metadata_.contains({"owner_groups": [group]}) for group in groups))
            )
        return statement.filter(or_(*clauses))
