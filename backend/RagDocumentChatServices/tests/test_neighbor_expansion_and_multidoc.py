from app.application.chat.use_cases.ask_document_chat import (
    AskDocumentChat,
    MAX_EXPANDED_CONTEXT_CHARS,
    MAX_EXPANDED_CONTEXT_CHUNKS,
)
from app.application.embeddings.use_cases.search_similar_chunks import SearchSimilarChunks
from app.domain.embeddings import SearchResult


class _FakeEmbeddingProvider:
    def embed_text(self, text: str) -> list[float]:
        return [1.0] + [0.0] * 383


class _FakeLLMProvider:
    def __init__(self) -> None:
        self.last_context: list[SearchResult] = []

    def answer_with_context(self, question, context, history=None, mode="qa") -> str:
        self.last_context = list(context)
        return "Respuesta sintetizada [Fuente 1]."


class _FakeVectorRepo:
    def __init__(self, search_hits: list[SearchResult], all_chunks: list[SearchResult] | None = None) -> None:
        self._search_hits = search_hits
        self._all_chunks = all_chunks if all_chunks is not None else search_hits
        self.search_calls: list[dict] = []

    def search_similar(self, query_vector, limit, min_score=0.0, document_ids=None, query_text=None):
        self.search_calls.append({"limit": limit, "min_score": min_score, "document_ids": document_ids})
        filtered = self._search_hits
        if document_ids:
            allowed = set(document_ids)
            filtered = [item for item in filtered if item.document_id in allowed]
        return filtered[:limit]

    def get_document_chunks(self, document_ids, limit_per_document):
        allowed = set(document_ids)
        return [item for item in self._all_chunks if item.document_id in allowed][:limit_per_document]

    def get_adjacent_chunks(self, document_id, chunk_indices):
        wanted = set(chunk_indices)
        return sorted(
            [item for item in self._all_chunks if item.document_id == document_id and item.chunk_index in wanted],
            key=lambda item: item.chunk_index,
        )


def _chunk(
    doc_id: str,
    idx: int,
    content: str,
    score: float,
    section: str | None = None,
    filename: str | None = None,
) -> SearchResult:
    meta = {"vector_score": score, "retrieval_channel": "vector"}
    if section is not None:
        meta["section"] = section
    return SearchResult(
        document_id=doc_id,
        chunk_id=f"{doc_id}-c{idx}",
        chunk_index=idx,
        content=content,
        score=score,
        filename=filename or f"{doc_id}.md",
        metadata=meta,
    )


def test_neighbor_expansion_includes_child_subsections_and_stops_at_unrelated_module():
    mod5 = "Finanzas y Dirección Financiera > 5 FINANCIACIÓN ALTERNATIVA Y GESTIÓN DE TESORERÍA"
    c10 = _chunk("doc-fin", 10, "5 FINANCIACIÓN ALTERNATIVA Y GESTIÓN DE TESORERÍA\nIntroducción al módulo.", 0.89, mod5)
    c11 = _chunk("doc-fin", 11, "1. Financiación bancaria vs alternativa.\n2. Pagarés en MARF.", 0.0, f"{mod5} > 1. Financiación bancaria")
    c12 = _chunk("doc-fin", 12, "3. Gestión de tesorería.\n4. Control de liquidez.", 0.0, f"{mod5} > 2. Gestión de tesorería")
    c13 = _chunk("doc-fin", 13, "6 CONTROL DE GESTIÓN\nPresupuestos anuales.", 0.0, "Finanzas y Dirección Financiera > 6 CONTROL DE GESTIÓN")
    other = _chunk("doc-fin", 30, "Mención aislada a tesorería en otro módulo.", 0.62, "Finanzas y Dirección Financiera > 9 OTRO MÓDULO")

    repo = _FakeVectorRepo(search_hits=[c10, other], all_chunks=[c10, c11, c12, c13, other])
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=5, min_score=0.35)
    llm = _FakeLLMProvider()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    answer = chat.execute("dame los temas del modulo FINANCIACIÓN ALTERNATIVA Y GESTIÓN DE TESORERÍA")
    assert answer.provider_status == "ok"

    returned_indices = [src.chunk_index for src in answer.sources]
    # Intro (10) + child subsections (11, 12) must be included in reading order; unrelated module (13) must stop!
    assert 10 in returned_indices
    assert 11 in returned_indices
    assert 12 in returned_indices
    assert 13 not in returned_indices
    # Zero duplicate citations.
    assert len(returned_indices) == len(set(returned_indices))
    assert returned_indices.index(10) < returned_indices.index(11) < returned_indices.index(12)


def test_neighbor_expansion_respects_deduplication_and_token_budget():
    sec = "Manual > Procedimiento Largo"
    long_text = "Contenido extenso del procedimiento operativo vigente. " * 22  # ~1210 chars -> capped to 1200
    all_chunks = [_chunk("doc-big", i, f"[#{i}] {long_text}", 0.85 - i * 0.01, sec) for i in range(20)]
    seeds = [all_chunks[0], all_chunks[1], all_chunks[5], all_chunks[10], all_chunks[15]]

    repo = _FakeVectorRepo(search_hits=seeds, all_chunks=all_chunks)
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=5, min_score=0.35)
    llm = _FakeLLMProvider()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    answer = chat.execute("explica el procedimiento largo")
    chunk_ids = [s.chunk_id for s in answer.sources]
    assert len(chunk_ids) == len(set(chunk_ids))
    assert len(answer.sources) <= MAX_EXPANDED_CONTEXT_CHUNKS
    assert sum(len(s.content) for s in answer.sources) <= MAX_EXPANDED_CONTEXT_CHARS


def test_multidoc_selection_balances_both_relevant_documents():
    doc_a_hits = [
        _chunk("doc-a", i, f"Política A cláusula {i} sobre vacaciones.", 0.88 - i * 0.01, "Vacaciones", "manual_a.pdf")
        for i in range(5)
    ]
    doc_b_hits = [
        _chunk("doc-b", i, f"Política B cláusula {i} sobre vacaciones.", 0.76 - i * 0.01, "Vacaciones", "manual_b.pdf")
        for i in range(4)
    ]

    repo = _FakeVectorRepo(search_hits=[*doc_a_hits, *doc_b_hits])
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=5, min_score=0.35)
    llm = _FakeLLMProvider()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    answer = chat.execute("compara las políticas de vacaciones", document_ids=["doc-a", "doc-b"])
    assert answer.provider_status == "ok"
    docs_in_context = {src.document_id for src in answer.sources}
    assert docs_in_context == {"doc-a", "doc-b"}
    assert sum(1 for src in answer.sources if src.document_id == "doc-b") >= 2


def test_multidoc_balancing_never_forces_chunks_below_min_similarity_score():
    doc_a_hit = _chunk("doc-a", 0, "El período de vacaciones anuales es de 22 días hábiles.", 0.84, "Vacaciones", "rrhh.pdf")
    doc_b_irrelevant = _chunk("doc-b", 0, "Receta de mantenimiento de calderas industriales.", 0.14, "Calderas", "planta.pdf")

    repo = _FakeVectorRepo(search_hits=[doc_a_hit, doc_b_irrelevant])
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=5, min_score=0.35)
    llm = _FakeLLMProvider()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    answer = chat.execute("¿Cuántos días de vacaciones corresponden?", document_ids=["doc-a", "doc-b"])
    assert answer.provider_status == "ok"
    assert [src.document_id for src in answer.sources] == ["doc-a"]


def test_global_scope_balances_competitive_documents_instead_of_monopolizing_one():
    doc_long = [
        _chunk("doc-long", i, f"Sección {i} de finanzas corporativas.", 0.84 - i * 0.01, f"Mod {i}", "finanzas.md")
        for i in range(6)
    ]
    doc_new = [
        _chunk("doc-new", 0, "Resumen ejecutivo del presupuesto 2026.", 0.78, "Presupuesto", "presupuesto_2026.pdf"),
        _chunk("doc-new", 1, "Metas financieras de tesorería 2026.", 0.75, "Presupuesto", "presupuesto_2026.pdf"),
    ]

    repo = _FakeVectorRepo(search_hits=[*doc_long, *doc_new])
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=5, min_score=0.35)
    llm = _FakeLLMProvider()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    answer = chat.execute("¿Qué dicen los documentos sobre finanzas y presupuesto?", document_ids=[])
    docs_in_context = {src.document_id for src in answer.sources}
    assert "doc-long" in docs_in_context
    assert "doc-new" in docs_in_context


def test_custom_search_stub_still_honors_max_context_chunks_24():
    class _StubSearch:
        def execute(self, question, document_ids=None):
            return [_chunk("doc", idx, "x" * 2400, 1.0) for idx in range(30)]

    llm = _FakeLLMProvider()
    chat = AskDocumentChat(_StubSearch(), llm)
    answer = chat.execute("New question")
    assert len(answer.sources) == 24
    assert all(len(src.content) == 1200 for src in answer.sources)
