from dataclasses import replace

from sqlalchemy import bindparam, case, func, literal, or_, select
from sqlalchemy.orm import Session

from app.config.security import is_superadmin_user, tenant_ids_for_role, tenant_memberships, user_groups, user_id
from app.domain.embeddings import DocumentProfileRecord, SearchResult
from app.infrastructure.database.models import DocumentAssignmentModel, DocumentEmbeddingModel, DocumentModel
from app.infrastructure.database.types import Vector

RRF_K = 60


def fuse_reciprocal_rank(
    vector_results: list[SearchResult],
    fts_results: list[SearchResult],
    limit: int,
    k: int = RRF_K,
) -> list[SearchResult]:
    """Combines vector and FTS result lists using Reciprocal Rank Fusion (RRF)."""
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
        per_doc_limit: int | None = None,
    ) -> list[SearchResult]:
        candidate_limit = max(limit * 3, limit)
        query_vector_param = bindparam("query_vector", query_vector, type_=Vector(384))
        distance = DocumentEmbeddingModel.embedding.op("<=>")(query_vector_param)
        score = (literal(1.0) - distance).label("score")
        per_doc_cap = int(per_doc_limit) if isinstance(per_doc_limit, int) and per_doc_limit > 0 else None

        if per_doc_cap is not None:
            vec_rn = func.row_number().over(
                partition_by=DocumentEmbeddingModel.document_id,
                order_by=distance.asc(),
            ).label("rn")
            vec_base = self._session.query(
                DocumentEmbeddingModel.chunk_id.label("chunk_id"),
                DocumentEmbeddingModel.document_id.label("document_id"),
                DocumentEmbeddingModel.chunk_index.label("chunk_index"),
                DocumentEmbeddingModel.chunk_content.label("chunk_content"),
                DocumentEmbeddingModel.metadata_.label("chunk_metadata"),
                score,
                distance.label("distance"),
                vec_rn,
            ).join(DocumentModel, DocumentEmbeddingModel.document_id == DocumentModel.document_id)
            vec_base = self._apply_access_filter(vec_base)
            if document_ids:
                vec_base = vec_base.filter(DocumentEmbeddingModel.document_id.in_(document_ids))
            else:
                vec_base = self._apply_active_lifecycle_filter(vec_base)
            ranked_vec_sq = vec_base.filter(score >= min_score).subquery("ranked_vec")
            vector_rows = (
                self._session.query(
                    ranked_vec_sq.c.chunk_id,
                    ranked_vec_sq.c.document_id,
                    ranked_vec_sq.c.chunk_index,
                    ranked_vec_sq.c.chunk_content,
                    ranked_vec_sq.c.chunk_metadata,
                    ranked_vec_sq.c.score,
                )
                .filter(ranked_vec_sq.c.rn <= per_doc_cap)
                .order_by(ranked_vec_sq.c.distance.asc())
                .limit(candidate_limit)
                .all()
            )
        else:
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
            else:
                statement = self._apply_active_lifecycle_filter(statement)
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
        if per_doc_cap is not None:
            fts_rn = func.row_number().over(
                partition_by=DocumentEmbeddingModel.document_id,
                order_by=fts_rank.desc(),
            ).label("rn")
            fts_base = self._session.query(
                DocumentEmbeddingModel.chunk_id.label("chunk_id"),
                DocumentEmbeddingModel.document_id.label("document_id"),
                DocumentEmbeddingModel.chunk_index.label("chunk_index"),
                DocumentEmbeddingModel.chunk_content.label("chunk_content"),
                DocumentEmbeddingModel.metadata_.label("chunk_metadata"),
                fts_rank,
                score.label("vector_score"),
                fts_rn,
            ).join(DocumentModel, DocumentEmbeddingModel.document_id == DocumentModel.document_id)
            fts_base = self._apply_access_filter(fts_base)
            if document_ids:
                fts_base = fts_base.filter(DocumentEmbeddingModel.document_id.in_(document_ids))
            else:
                fts_base = self._apply_active_lifecycle_filter(fts_base)
            ranked_fts_sq = fts_base.filter(DocumentEmbeddingModel.content_tsv.op("@@")(ts_query)).subquery("ranked_fts")
            fts_rows = (
                self._session.query(
                    ranked_fts_sq.c.chunk_id,
                    ranked_fts_sq.c.document_id,
                    ranked_fts_sq.c.chunk_index,
                    ranked_fts_sq.c.chunk_content,
                    ranked_fts_sq.c.chunk_metadata,
                    ranked_fts_sq.c.fts_rank,
                    ranked_fts_sq.c.vector_score,
                )
                .filter(ranked_fts_sq.c.rn <= per_doc_cap)
                .order_by(ranked_fts_sq.c.fts_rank.desc())
                .limit(candidate_limit)
                .all()
            )
        else:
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
            else:
                fts_stmt = self._apply_active_lifecycle_filter(fts_stmt)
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
        unique_ids = list(dict.fromkeys(doc_id for doc_id in document_ids if doc_id))
        if not unique_ids:
            return []

        per_doc_cap = max(1, limit_per_document)
        rn = func.row_number().over(
            partition_by=DocumentEmbeddingModel.document_id,
            order_by=DocumentEmbeddingModel.chunk_index.asc(),
        ).label("rn")
        base_stmt = self._session.query(
            DocumentEmbeddingModel.chunk_id.label("chunk_id"),
            DocumentEmbeddingModel.document_id.label("document_id"),
            DocumentEmbeddingModel.chunk_index.label("chunk_index"),
            DocumentEmbeddingModel.chunk_content.label("chunk_content"),
            DocumentEmbeddingModel.metadata_.label("chunk_metadata"),
            rn,
        ).join(DocumentModel, DocumentEmbeddingModel.document_id == DocumentModel.document_id)
        base_stmt = self._apply_access_filter(base_stmt)
        ranked_sq = base_stmt.filter(DocumentEmbeddingModel.document_id.in_(unique_ids)).subquery("doc_chunks")
        rows = (
            self._session.query(
                ranked_sq.c.chunk_id,
                ranked_sq.c.document_id,
                ranked_sq.c.chunk_index,
                ranked_sq.c.chunk_content,
                ranked_sq.c.chunk_metadata,
            )
            .filter(ranked_sq.c.rn <= per_doc_cap)
            .order_by(ranked_sq.c.chunk_index.asc(), ranked_sq.c.document_id.asc())
            .all()
        )
        return [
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
        ]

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
        """Lists distinct indexed ACTIVE document_id and filename pairs accessible to the current user."""
        filename_expr = func.min(DocumentEmbeddingModel.metadata_["filename"].astext).label("filename")
        statement = self._session.query(
            DocumentEmbeddingModel.document_id,
            filename_expr,
        ).join(DocumentModel, DocumentEmbeddingModel.document_id == DocumentModel.document_id)
        statement = self._apply_access_filter(statement)
        statement = self._apply_active_lifecycle_filter(statement)
        rows = (
            statement.group_by(DocumentEmbeddingModel.document_id)
            .order_by(DocumentEmbeddingModel.document_id.asc())
            .limit(max(1, limit))
            .all()
        )
        return [(str(row.document_id), str(row.filename or "")) for row in rows]

    def get_structured_chunks(
        self,
        document_ids: list[str],
        limit_per_document: int = 6,
        query_text: str | None = None,
    ) -> list[SearchResult]:
        """Retrieves high-structural-density chunks (tables, key:value pairs, quantitative values) in one SQL query."""
        unique_ids = list(dict.fromkeys(doc_id for doc_id in document_ids if doc_id))
        if not unique_ids:
            return []

        per_doc_cap = max(1, limit_per_document)
        has_table = DocumentEmbeddingModel.chunk_content.op("~")(r"\|[^|\n]+\|[^|\n]+\|")
        has_kv = DocumentEmbeddingModel.chunk_content.op("~")(r"(?m)^[ \t\-*•]*[^:\n]{2,40}:[ \t]+\S+")
        has_digits = DocumentEmbeddingModel.chunk_content.op("~")(r"\d")
        struct_score = (
            case((has_table, 2), else_=0)
            + case((has_kv, 2), else_=0)
            + case((has_digits, 1), else_=0)
        ).label("struct_score")

        clean_query = (query_text or "").strip()
        if clean_query:
            ts_query = func.websearch_to_tsquery("spanish", clean_query)
            fts_rank = func.ts_rank_cd(DocumentEmbeddingModel.content_tsv, ts_query).label("fts_rank")
            match_clause = or_(struct_score >= 2, DocumentEmbeddingModel.content_tsv.op("@@")(ts_query))
        else:
            fts_rank = literal(0.0).label("fts_rank")
            match_clause = struct_score >= 2

        rn = func.row_number().over(
            partition_by=DocumentEmbeddingModel.document_id,
            order_by=(struct_score.desc(), fts_rank.desc(), DocumentEmbeddingModel.chunk_index.asc()),
        ).label("rn")

        base_stmt = self._session.query(
            DocumentEmbeddingModel.chunk_id.label("chunk_id"),
            DocumentEmbeddingModel.document_id.label("document_id"),
            DocumentEmbeddingModel.chunk_index.label("chunk_index"),
            DocumentEmbeddingModel.chunk_content.label("chunk_content"),
            DocumentEmbeddingModel.metadata_.label("chunk_metadata"),
            fts_rank,
            rn,
        ).join(DocumentModel, DocumentEmbeddingModel.document_id == DocumentModel.document_id)
        base_stmt = self._apply_access_filter(base_stmt)
        ranked_sq = base_stmt.filter(
            DocumentEmbeddingModel.document_id.in_(unique_ids),
            match_clause,
        ).subquery("structured_chunks")

        rows = (
            self._session.query(
                ranked_sq.c.chunk_id,
                ranked_sq.c.document_id,
                ranked_sq.c.chunk_index,
                ranked_sq.c.chunk_content,
                ranked_sq.c.chunk_metadata,
                ranked_sq.c.fts_rank,
            )
            .filter(ranked_sq.c.rn <= per_doc_cap)
            .order_by(ranked_sq.c.document_id.asc(), ranked_sq.c.rn.asc())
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
                metadata={
                    **(row.chunk_metadata or {}),
                    "retrieval_channel": "structured",
                    "fts_rank": float(row.fts_rank or 0.0),
                },
            )
            for row in rows
        ]

    def get_document_profiles(
        self,
        document_ids: list[str] | None = None,
        limit: int = 24,
    ) -> list[DocumentProfileRecord]:
        """Reads saved document_profile JSONB entries in one SQL query strictly under _apply_access_filter."""
        unique_ids = list(dict.fromkeys(doc_id for doc_id in (document_ids or []) if doc_id))
        statement = self._session.query(
            DocumentModel.document_id,
            DocumentModel.metadata_["original_filename"].astext.label("original_filename"),
            DocumentModel.document_profile,
        )
        statement = self._apply_access_filter(statement)
        statement = statement.filter(DocumentModel.document_profile.is_not(None))
        if unique_ids:
            statement = statement.filter(DocumentModel.document_id.in_(unique_ids))
        else:
            statement = self._apply_active_lifecycle_filter(statement)
        rows = statement.order_by(DocumentModel.document_id.asc()).limit(max(1, limit)).all()

        records: list[DocumentProfileRecord] = []
        for row in rows:
            if not isinstance(row.document_profile, dict) or not row.document_profile:
                continue
            resolved_name = row.original_filename or row.document_profile.get("official_title") or None
            records.append(
                DocumentProfileRecord(
                    document_id=str(row.document_id),
                    filename=str(resolved_name) if resolved_name else None,
                    profile=row.document_profile,
                )
            )
        return records

    def get_lifecycle_warnings(self, document_ids: list[str]) -> list[dict]:
        """Returns warnings for explicitly selected DRAFT/SUPERSEDED documents plus any current ACTIVE sibling."""
        unique_ids = list(dict.fromkeys(doc_id for doc_id in document_ids if doc_id))
        if not unique_ids:
            return []

        statement = self._session.query(
            DocumentModel.document_id,
            DocumentModel.filename,
            DocumentModel.lifecycle_status,
            DocumentModel.version_group_id,
            DocumentModel.version_number,
        )
        statement = self._apply_access_filter(statement)
        flagged_rows = (
            statement.filter(
                DocumentModel.document_id.in_(unique_ids),
                DocumentModel.lifecycle_status.in_(("DRAFT", "SUPERSEDED")),
            )
            .order_by(DocumentModel.document_id.asc())
            .all()
        )
        if not flagged_rows:
            return []

        group_ids = list(
            dict.fromkeys(
                str(row.version_group_id or row.document_id)
                for row in flagged_rows
                if (row.version_group_id or row.document_id)
            )
        )
        active_by_group: dict[str, tuple[str, str, int]] = {}
        if group_ids:
            active_stmt = self._session.query(
                DocumentModel.version_group_id,
                DocumentModel.document_id,
                DocumentModel.filename,
                DocumentModel.version_number,
            )
            active_stmt = self._apply_access_filter(active_stmt)
            active_stmt = self._apply_active_lifecycle_filter(active_stmt)
            active_rows = (
                active_stmt.filter(DocumentModel.version_group_id.in_(group_ids))
                .order_by(DocumentModel.version_number.desc(), DocumentModel.document_id.asc())
                .all()
            )
            for active_row in active_rows:
                group_key = str(active_row.version_group_id or active_row.document_id)
                if group_key not in active_by_group:
                    active_by_group[group_key] = (
                        str(active_row.document_id),
                        str(active_row.filename or ""),
                        int(active_row.version_number or 1),
                    )

        warnings: list[dict] = []
        for row in flagged_rows:
            group_key = str(row.version_group_id or row.document_id)
            active_info = active_by_group.get(group_key)
            status_code = str(row.lifecycle_status or "").upper()
            status_label = "Borrador" if status_code == "DRAFT" else "Obsoleto"
            version_number = int(row.version_number or 1)
            filename = str(row.filename or "")
            if active_info is not None:
                active_doc_id, active_filename, active_version = active_info
                message = (
                    f"{filename} (v{version_number}) está en estado {status_label}. "
                    f"La versión vigente actual es v{active_version} ({active_filename})."
                )
            else:
                active_doc_id, active_filename, active_version = None, None, None
                message = f"{filename} (v{version_number}) está en estado {status_label}."

            warnings.append(
                {
                    "document_id": str(row.document_id),
                    "filename": filename,
                    "lifecycle_status": status_code,
                    "version_number": version_number,
                    "active_document_id": active_doc_id,
                    "active_filename": active_filename,
                    "active_version_number": active_version,
                    "message": message,
                }
            )
        return warnings

    @staticmethod
    def _apply_active_lifecycle_filter(statement):
        return statement.filter(
            DocumentModel.status == "PROCESSED",
            DocumentModel.lifecycle_status == "ACTIVE",
        )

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
