from types import SimpleNamespace

from app.application.chat.use_cases.ask_document_chat import AskDocumentChat
from app.application.embeddings.use_cases.search_similar_chunks import SearchSimilarChunks
from app.domain.embeddings import SearchResult
from app.infrastructure.database.repositories.vector_repository_pgvector import VectorRepositoryPgVector


class _FakeQuery:
    def __init__(self, rows=None) -> None:
        self.rows = rows if rows is not None else []
        self.filters: list[object] = []

    def join(self, *args, **kwargs):
        return self

    def filter(self, *clauses):
        self.filters.extend(clauses)
        return self

    def group_by(self, *args, **kwargs):
        return self

    def order_by(self, *args, **kwargs):
        return self

    def limit(self, *args, **kwargs):
        return self

    def subquery(self, name=None):
        columns = SimpleNamespace(
            chunk_id=SimpleNamespace(),
            document_id=SimpleNamespace(),
            chunk_index=SimpleNamespace(),
            chunk_content=SimpleNamespace(),
            chunk_metadata=SimpleNamespace(),
            score=SimpleNamespace(),
            distance=SimpleNamespace(asc=lambda: "dist_asc"),
            rn=SimpleNamespace(__le__=lambda self, other: "rn_le"),
            fts_rank=SimpleNamespace(desc=lambda: "fts_desc"),
            vector_score=SimpleNamespace(),
        )
        return SimpleNamespace(c=columns, filters=self.filters)

    def all(self):
        return self.rows


class _SequencedSession:
    def __init__(self, queries: list[_FakeQuery]) -> None:
        self._queries = list(queries)
        self.created: list[_FakeQuery] = []

    def query(self, *args, **kwargs):
        q = self._queries.pop(0) if self._queries else _FakeQuery()
        self.created.append(q)
        return q


def _filter_sql_strings(query: _FakeQuery) -> str:
    return " | ".join(str(clause) for clause in query.filters)


def test_global_search_profiles_and_catalog_exclude_draft_and_superseded() -> None:
    session = _SequencedSession([_FakeQuery([]), _FakeQuery([]), _FakeQuery([])])
    repo = VectorRepositoryPgVector(session=session, current_user={"sub": "u-1", "is_superadmin": True})

    repo.search_similar(query_vector=[0.1] * 384, limit=5, min_score=0.3, document_ids=None, query_text=None)
    repo.list_authorized_documents(limit=10)
    repo.get_document_profiles(document_ids=None, limit=10)

    for q in session.created:
        sql = _filter_sql_strings(q)
        assert "documents.status" in sql
        assert "documents.lifecycle_status" in sql


def test_explicit_document_selection_allows_non_active_queries_without_active_filter() -> None:
    session = _SequencedSession([_FakeQuery([]), _FakeQuery([])])
    repo = VectorRepositoryPgVector(session=session, current_user={"sub": "u-1", "is_superadmin": True})

    repo.search_similar(query_vector=[0.1] * 384, limit=5, min_score=0.3, document_ids=["doc-draft"], query_text=None)
    repo.get_document_profiles(document_ids=["doc-draft"], limit=10)

    for q in session.created:
        sql = _filter_sql_strings(q)
        assert "documents.lifecycle_status" not in sql


def test_get_lifecycle_warnings_returns_active_sibling_reference() -> None:
    flagged_row = SimpleNamespace(
        document_id="doc-v1",
        filename="Manual_B.md",
        lifecycle_status="SUPERSEDED",
        version_group_id="grp-1",
        version_number=1,
    )
    active_row = SimpleNamespace(
        version_group_id="grp-1",
        document_id="doc-v2",
        filename="Manual_B_v2.md",
        version_number=2,
    )
    session = _SequencedSession([_FakeQuery([flagged_row]), _FakeQuery([active_row])])
    repo = VectorRepositoryPgVector(session=session, current_user={"sub": "u-1", "is_superadmin": True})

    warnings = repo.get_lifecycle_warnings(["doc-v1"])

    assert len(warnings) == 1
    assert warnings[0]["document_id"] == "doc-v1"
    assert warnings[0]["lifecycle_status"] == "SUPERSEDED"
    assert warnings[0]["active_document_id"] == "doc-v2"
    assert warnings[0]["active_version_number"] == 2
    assert "Manual_B_v2.md" in warnings[0]["message"]


class _StubEmbedding:
    def embed_text(self, text: str) -> list[float]:
        return [0.1] * 384


class _StubVectorRepo:
    def __init__(self, warnings: list[dict]) -> None:
        self._warnings = warnings

    def search_similar(self, **kwargs) -> list[SearchResult]:
        return [
            SearchResult(
                document_id="doc-v1",
                chunk_id="c-1",
                chunk_index=0,
                content="Vigencia anual de prueba para procedimiento operativo.",
                score=0.88,
                filename="Procedimiento_C.md",
                metadata={"filename": "Procedimiento_C.md", "vector_score": 0.88},
            )
        ]

    def get_lifecycle_warnings(self, document_ids: list[str]) -> list[dict]:
        return self._warnings


class _StubLlm:
    def answer_with_context(self, question: str, results, **kwargs) -> str:
        return "La vigencia indicada es anual [Fuente 1]."

    def stream_answer_with_context(self, question: str, results, **kwargs):
        yield "La vigencia indicada "
        yield "es anual [Fuente 1]."


def test_chat_execute_and_stream_prepend_notice_for_explicit_non_active_doc() -> None:
    warnings = [
        {
            "document_id": "doc-v1",
            "filename": "Procedimiento_C.md",
            "lifecycle_status": "SUPERSEDED",
            "version_number": 1,
            "active_document_id": "doc-v2",
            "active_filename": "Procedimiento_C_v2.md",
            "active_version_number": 2,
            "message": "Procedimiento_C.md (v1) está en estado Obsoleto.",
        }
    ]
    search = SearchSimilarChunks(_StubEmbedding(), _StubVectorRepo(warnings), limit=5, min_score=0.35)
    use_case = AskDocumentChat(search_similar_chunks=search, llm_provider=_StubLlm(), min_similarity_score=0.35)

    answer = use_case.execute("¿Cuál es la vigencia?", document_ids=["doc-v1"])
    assert "Aviso de vigencia" in answer.answer
    assert "Obsoleta" in answer.answer
    assert "Procedimiento_C_v2.md" in answer.answer
    assert len(answer.lifecycle_warnings) == 1

    events = list(use_case.execute_stream("¿Cuál es la vigencia?", document_ids=["doc-v1"]))
    meta_event = next(data for name, data in events if name == "meta")
    assert len(meta_event["lifecycle_warnings"]) == 1
    done_text = next(data for name, data in events if name == "done")
    assert "Aviso de vigencia" in done_text
    assert "La vigencia indicada es anual [Fuente 1]." in done_text
