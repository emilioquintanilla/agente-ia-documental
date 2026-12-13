from app.application.chat.use_cases.ask_document_chat import (
    AskDocumentChat,
    MAX_COMPARATIVE_CONTEXT_CHARS,
    MAX_COMPARATIVE_CONTEXT_CHUNKS,
    MAX_COMPARATIVE_DOCS,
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
        self.last_mode: str = ""

    def answer_with_context(self, question, context, history=None, mode="qa") -> str:
        self.last_context = list(context)
        self.last_mode = mode
        return "Respuesta sintetizada [Fuente 1]."


class _FakeVectorRepo:
    def __init__(self, search_hits: list[SearchResult], all_chunks: list[SearchResult] | None = None) -> None:
        self._search_hits = search_hits
        self._all_chunks = all_chunks if all_chunks is not None else search_hits
        self.search_calls: list[dict] = []
        self.doc_chunk_calls: list[dict] = []
        self.structured_calls: list[dict] = []

    def search_similar(
        self,
        query_vector,
        limit,
        min_score=0.0,
        document_ids=None,
        query_text=None,
        per_doc_limit=None,
    ):
        self.search_calls.append(
            {
                "limit": limit,
                "min_score": min_score,
                "document_ids": list(document_ids) if document_ids is not None else None,
                "per_doc_limit": per_doc_limit,
            }
        )
        filtered = self._search_hits
        if document_ids:
            allowed = set(document_ids)
            filtered = [item for item in filtered if item.document_id in allowed]
        if per_doc_limit is not None and per_doc_limit > 0:
            # Simulates SQL ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY score DESC) in a single call.
            counts: dict[str, int] = {}
            windowed: list[SearchResult] = []
            for item in sorted(filtered, key=lambda hit: hit.score, reverse=True):
                seen = counts.get(item.document_id, 0)
                if seen < per_doc_limit:
                    counts[item.document_id] = seen + 1
                    windowed.append(item)
            return windowed[:limit]
        return filtered[:limit]

    def get_document_chunks(self, document_ids, limit_per_document):
        self.doc_chunk_calls.append(
            {"document_ids": list(document_ids), "limit_per_document": limit_per_document}
        )
        allowed = set(document_ids)
        counts: dict[str, int] = {}
        collected: list[SearchResult] = []
        for item in sorted(self._all_chunks, key=lambda c: (c.document_id, c.chunk_index)):
            if item.document_id not in allowed:
                continue
            seen = counts.get(item.document_id, 0)
            if seen < limit_per_document:
                counts[item.document_id] = seen + 1
                collected.append(item)
        return collected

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
    mod5 = "Documento Operativo Alfa > 5 OPERACIONES GENERALES Y CONTROL DE INVENTARIO"
    c10 = _chunk("doc-alfa", 10, "5 OPERACIONES GENERALES Y CONTROL DE INVENTARIO\nIntroducción al módulo.", 0.89, mod5)
    c11 = _chunk(
        "doc-alfa",
        11,
        "1. Recepción verificada frente a orden.\n2. Registro de lotes en almacén.",
        0.0,
        f"{mod5} > 1. Recepción verificada",
    )
    c12 = _chunk(
        "doc-alfa",
        12,
        "3. Control de stock.\n4. Revisión de disponibilidad.",
        0.0,
        f"{mod5} > 2. Control de stock",
    )
    c13 = _chunk(
        "doc-alfa",
        13,
        "6 AUDITORÍA DE PROCESOS\nInspecciones anuales.",
        0.0,
        "Documento Operativo Alfa > 6 AUDITORÍA DE PROCESOS",
    )
    other = _chunk(
        "doc-alfa",
        30,
        "Mención aislada a inventario en otro módulo.",
        0.62,
        "Documento Operativo Alfa > 9 OTRO MÓDULO",
    )

    repo = _FakeVectorRepo(search_hits=[c10, other], all_chunks=[c10, c11, c12, c13, other])
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=5, min_score=0.35)
    llm = _FakeLLMProvider()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    answer = chat.execute("dame los temas del modulo OPERACIONES GENERALES Y CONTROL DE INVENTARIO")
    assert answer.provider_status == "ok"

    returned_indices = [src.chunk_index for src in answer.sources]
    assert 10 in returned_indices
    assert 11 in returned_indices
    assert 12 in returned_indices
    assert 13 not in returned_indices
    assert len(returned_indices) == len(set(returned_indices))
    assert returned_indices.index(10) < returned_indices.index(11) < returned_indices.index(12)


def test_neighbor_expansion_respects_deduplication_and_token_budget():
    sec = "Manual > Procedimiento Largo"
    long_text = "Contenido extenso del procedimiento operativo vigente. " * 22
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


def test_multidoc_selection_balances_both_relevant_documents_in_single_sql_call():
    doc_a_hits = [
        _chunk("doc-a", i, f"Norma A cláusula {i}: plazo de respuesta de 15 días hábiles.", 0.88 - i * 0.01, "Plazos", "manual_a.pdf")
        for i in range(5)
    ]
    doc_b_hits = [
        _chunk("doc-b", i, f"Norma B cláusula {i}: plazo de respuesta de 30 días hábiles.", 0.76 - i * 0.01, "Plazos", "manual_b.pdf")
        for i in range(4)
    ]

    repo = _FakeVectorRepo(search_hits=[*doc_a_hits, *doc_b_hits])
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=5, min_score=0.35)
    llm = _FakeLLMProvider()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    answer = chat.execute("¿Cuáles son los plazos de respuesta vigentes?", document_ids=["doc-a", "doc-b"])
    assert answer.provider_status == "ok"
    # Executed in ONE single search_similar SQL call with per_doc_limit (zero Python N+1 loop)!
    assert len(repo.search_calls) == 1
    assert repo.search_calls[0]["per_doc_limit"] is not None
    docs_in_context = {src.document_id for src in answer.sources}
    assert docs_in_context == {"doc-a", "doc-b"}
    assert sum(1 for src in answer.sources if src.document_id == "doc-b") >= 2


def test_multidoc_balancing_never_forces_chunks_below_min_similarity_score():
    doc_a_hit = _chunk("doc-a", 0, "El período de garantía estándar es de 24 meses continuos.", 0.84, "Garantía", "documento_a.pdf")
    doc_b_irrelevant = _chunk("doc-b", 0, "Instrucciones de embalaje para transporte marítimo.", 0.14, "Embalaje", "protocolo_b.pdf")

    repo = _FakeVectorRepo(search_hits=[doc_a_hit, doc_b_irrelevant])
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=5, min_score=0.35)
    llm = _FakeLLMProvider()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    answer = chat.execute("¿Cuál es el período de garantía estándar?", document_ids=["doc-a", "doc-b"])
    assert answer.provider_status == "ok"
    assert [src.document_id for src in answer.sources] == ["doc-a"]


def test_global_scope_balances_three_competitive_documents_by_default_in_single_sql_call():
    # Even if doc-long has 8 high-scoring chunks that would otherwise monopolize a naive top-5 query,
    # single-SQL per-document windowing + default diversity balances all 3 relevant documents!
    doc_long = [
        _chunk("doc-long", i, f"Sección {i} sobre auditoría operativa y protocolos de control.", 0.86 - i * 0.005, f"Sec {i}", "manual.md")
        for i in range(8)
    ]
    doc_two = [
        _chunk("doc-two", 0, "Protocolo de auditoría trimestral y métricas de cumplimiento.", 0.78, "Auditoría", "protocolo_2026.pdf"),
        _chunk("doc-two", 1, "Calendario de revisiones técnicas del primer semestre.", 0.75, "Auditoría", "protocolo_2026.pdf"),
    ]
    doc_three = [
        _chunk("doc-three", 0, "Criterios de verificación documental y trazabilidad.", 0.74, "Verificación", "especificacion_c.md"),
        _chunk("doc-three", 1, "Umbrales de aceptación en controles periódicos.", 0.71, "Verificación", "especificacion_c.md"),
    ]

    repo = _FakeVectorRepo(search_hits=[*doc_long, *doc_two, *doc_three])
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=5, min_score=0.35)
    llm = _FakeLLMProvider()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    answer = chat.execute("¿Qué establecen las normas vigentes sobre auditoría y verificación?", document_ids=[])
    assert answer.provider_status == "ok"
    assert len(repo.search_calls) == 1
    assert repo.search_calls[0]["per_doc_limit"] is not None
    docs_in_context = {src.document_id for src in answer.sources}
    assert docs_in_context == {"doc-long", "doc-two", "doc-three"}


def test_decision_query_without_compare_keyword_evaluates_all_candidate_documents_and_supports_matriz_cuadro():
    class _DecisionRepo(_FakeVectorRepo):
        def __init__(self, search_hits, all_chunks, authorized_docs):
            super().__init__(search_hits, all_chunks)
            self._authorized_docs = authorized_docs

        def list_authorized_documents(self, limit=50):
            return self._authorized_docs[:limit]

        def get_structured_chunks(self, document_ids, limit_per_document=6, query_text=None):
            self.structured_calls.append(
                {"document_ids": list(document_ids), "limit_per_document": limit_per_document}
            )
            allowed = set(document_ids)
            return [c for c in self._all_chunks if c.document_id in allowed and ":" in c.content][: limit_per_document * len(allowed)]

    # Doc A dominates raw top-5 similarity with 5 chunks, while Doc B and Doc C also meet/fail specific criteria.
    doc_a = [
        _chunk("doc-a", i, f"Descripción general de la Opción Alfa bloque {i} con cobertura regional.", 0.87 - i * 0.01, "Descripción", "Documento_A.md")
        for i in range(1, 6)
    ]
    doc_a_specs = _chunk(
        "doc-a",
        20,
        "Especificaciones: Plazo de entrega: 45 días. Soporte: 8x5. Garantía: 12 meses.",
        0.72,
        "Especificaciones",
        "Documento_A.md",
    )
    doc_b_specs = _chunk(
        "doc-b",
        18,
        "Especificaciones: Plazo de entrega: 20 días. Soporte: 24/7. Garantía: 24 meses.",
        0.76,
        "Especificaciones",
        "Manual_B.md",
    )
    doc_c_specs = _chunk(
        "doc-c",
        15,
        "Especificaciones: Plazo de entrega: 25 días. Soporte: 24/7. Garantía: 6 meses.",
        0.74,
        "Especificaciones",
        "Especificacion_C.md",
    )

    all_chunks = [*doc_a, doc_a_specs, doc_b_specs, doc_c_specs]
    repo = _DecisionRepo(
        search_hits=all_chunks,
        all_chunks=all_chunks,
        authorized_docs=[
            ("doc-a", "Documento_A.md"),
            ("doc-b", "Manual_B.md"),
            ("doc-c", "Especificacion_C.md"),
        ],
    )
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=5, min_score=0.35)
    llm = _FakeLLMProvider()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    # 1. Decision query WITHOUT the word "comparar": must retrieve all 3 candidate documents in evaluation mode!
    decision = chat.execute(
        "Necesito elegir una opción bajo tres requisitos estrictos: plazo menor a 30 días, soporte 24/7 y garantía de 12 meses. ¿Cuál cumple?",
        document_ids=[],
    )
    assert decision.provider_status == "ok"
    assert llm.last_mode == "evaluation"
    assert {s.document_id for s in decision.sources} == {"doc-a", "doc-b", "doc-c"}
    assert any(s.document_id == "doc-b" and s.chunk_index == 18 for s in decision.sources)
    # Batched context/structured calls (1 call each across active_docs, zero N+1 per-document SQL loops)!
    assert len(repo.doc_chunk_calls) == 1
    assert len(repo.structured_calls) == 1

    # 2. Structural requests with "matriz" and "cuadro" activate mode="comparative"!
    matrix_ans = chat.execute("Organiza una matriz de evaluación entre las opciones disponibles", document_ids=[])
    assert matrix_ans.provider_status == "ok"
    assert llm.last_mode == "comparative"

    chart_ans = chat.execute("Presenta en un cuadro las condiciones de cada documento", document_ids=[])
    assert chart_ans.provider_status == "ok"
    assert llm.last_mode == "comparative"


def test_custom_search_stub_still_honors_max_context_chunks_24():
    class _StubSearch:
        def execute(self, question, document_ids=None):
            return [_chunk("doc", idx, "x" * 2400, 1.0) for idx in range(30)]

    llm = _FakeLLMProvider()
    chat = AskDocumentChat(_StubSearch(), llm)
    answer = chat.execute("New question")
    assert len(answer.sources) == 24
    assert all(len(src.content) == 1200 for src in answer.sources)


def test_anti_noise_deprioritizes_empty_dividers_and_general_toc_without_penalizing_operational_lists():
    from app.application.chat.use_cases.ask_document_chat import _is_low_substance_chunk

    divider = _chunk(
        "doc-beta",
        3,
        "[Documento: Manual Tecnico Beta | Sección: 10/ Especificaciones Generales]\n"
        "10/ Especificaciones Generales\nManual Tecnico Beta",
        0.86,
        "10/ Especificaciones Generales",
        "Manual-Tecnico-Beta.md",
    )
    toc = _chunk(
        "doc-beta",
        1,
        "Índice\n01/ Introducción\n02/ Alcance\n03/ Metodología\n10/ Especificaciones Generales",
        0.84,
        "Índice",
        "Manual-Tecnico-Beta.md",
    )
    real_specs = _chunk(
        "doc-beta",
        15,
        "[Documento: Manual Tecnico Beta | Sección: Especificaciones]\n"
        "Régimen: Continuo. Inicio operativo: Septiembre 2026. Vigencia: 9 meses. "
        "Código de protocolo REG-09 y soporte técnico dedicado de segundo nivel.",
        0.79,
        "Especificaciones",
        "Manual-Tecnico-Beta.md",
    )
    operational_list = _chunk(
        "doc-alfa",
        33,
        "[Documento: Documento Operativo Alfa | Sección: 5 OPERACIONES GENERALES]\n"
        "1. Verificar integridad del suministro recibido.\n"
        "2. Evaluar registro de lote en sistema central.\n"
        "3. Contrastar parámetros con umbrales técnicos.\n"
        "4. Emitir acta al comité de supervisión.",
        0.80,
        "5 OPERACIONES GENERALES",
        "Documento-Operativo-Alfa.md",
    )

    assert _is_low_substance_chunk(divider) is True
    assert _is_low_substance_chunk(toc) is True
    assert _is_low_substance_chunk(real_specs) is False
    assert _is_low_substance_chunk(operational_list) is False

    repo = _FakeVectorRepo(
        search_hits=[divider, toc, real_specs],
        all_chunks=[toc, divider, real_specs],
    )
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=1, min_score=0.35)
    llm = _FakeLLMProvider()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    answer = chat.execute("¿Cuáles son las especificaciones del Manual Técnico Beta?")
    assert answer.provider_status == "ok"
    assert answer.sources[0].chunk_index == 15


def test_comparative_evaluation_returns_balanced_substantive_chunks_within_conservative_groq_budget():
    class _AuthorizedVectorRepo(_FakeVectorRepo):
        def __init__(self, search_hits, all_chunks, authorized_docs):
            super().__init__(search_hits, all_chunks)
            self._authorized_docs = authorized_docs

        def list_authorized_documents(self, limit=24):
            return self._authorized_docs[:limit]

    beta_divider = _chunk(
        "doc-beta",
        3,
        "10/ Datos Generales\nManual Tecnico Beta",
        0.88,
        "10/ Datos Generales",
        "Manual-Tecnico-Beta.md",
    )
    beta_chunks = [
        beta_divider,
        _chunk(
            "doc-beta",
            15,
            "Especificaciones: Régimen Continuo. Inicio: Septiembre 2026. Vigencia: 9 meses. Código REG-01 y monitoreo automatizado.",
            0.80,
            "Datos Generales",
            "Manual-Tecnico-Beta.md",
        ),
        _chunk(
            "doc-beta",
            2,
            "Objetivos del manual: estandarizar la captura de telemetría, alertas tempranas y trazabilidad operativa.",
            0.77,
            "Objetivos",
            "Manual-Tecnico-Beta.md",
        ),
        _chunk(
            "doc-beta",
            8,
            "Metodología: verificación en tiempo real, pruebas de carga programadas y revisión mensual de indicadores.",
            0.74,
            "Metodología",
            "Manual-Tecnico-Beta.md",
        ),
        _chunk(
            "doc-beta",
            12,
            "Estructura técnica: 10 secciones modulares de monitoreo, calibración cuantitativa y automatización de reportes.",
            0.72,
            "Estructura",
            "Manual-Tecnico-Beta.md",
        ),
    ]
    alfa_chunks = [
        _chunk(
            "doc-alfa",
            1,
            "Especificaciones de Documento Operativo Alfa: Régimen Mixto. Vigencia: 12 meses. Certificación interna de control.",
            0.79,
            "Datos Generales",
            "Documento-Operativo-Alfa.md",
        ),
        _chunk(
            "doc-alfa",
            4,
            "Alcance aplicable a supervisores de planta, analistas de control y coordinadores de abastecimiento regional.",
            0.75,
            "Alcance",
            "Documento-Operativo-Alfa.md",
        ),
        _chunk(
            "doc-alfa",
            9,
            "Arquitectura documental: 12 capítulos sobre auditoría de almacén, conciliación de inventarios y trazabilidad.",
            0.73,
            "Arquitectura",
            "Documento-Operativo-Alfa.md",
        ),
        _chunk(
            "doc-alfa",
            14,
            "Procedimiento basado en listas de verificación, simulaciones operativas y resolución de incidencias críticas.",
            0.71,
            "Procedimiento",
            "Documento-Operativo-Alfa.md",
        ),
    ]

    all_chunks = [*beta_chunks, *alfa_chunks]
    repo = _AuthorizedVectorRepo(
        search_hits=all_chunks,
        all_chunks=all_chunks,
        authorized_docs=[
            ("doc-beta", "Manual-Tecnico-Beta.md"),
            ("doc-alfa", "Documento-Operativo-Alfa.md"),
        ],
    )
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=5, min_score=0.35)
    llm = _FakeLLMProvider()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    answer = chat.execute("Realizar un resumen de condiciones de cada documento", document_ids=[])
    assert answer.provider_status == "ok"

    beta_sources = [s for s in answer.sources if s.document_id == "doc-beta"]
    alfa_sources = [s for s in answer.sources if s.document_id == "doc-alfa"]
    assert len(beta_sources) >= 4
    assert len(alfa_sources) >= 4
    assert any(s.chunk_index == 15 for s in beta_sources)
    assert len(answer.sources) <= MAX_COMPARATIVE_CONTEXT_CHUNKS
    assert sum(len(s.content) for s in answer.sources) <= MAX_COMPARATIVE_CONTEXT_CHARS
    assert len({s.chunk_id for s in answer.sources}) == len(answer.sources)


def test_comparative_mode_with_more_than_four_documents_filters_top_relevant_by_similarity_and_title():
    class _LargeLibraryRepo(_FakeVectorRepo):
        def __init__(self, search_hits, all_chunks, authorized_docs):
            super().__init__(search_hits, all_chunks)
            self._authorized_docs = authorized_docs

        def list_authorized_documents(self, limit=24):
            return self._authorized_docs[:limit]

    authorized_docs = [
        ("doc-1", "Protocolo-Monitoreo-Sensores.md"),
        ("doc-2", "Protocolo-Monitoreo-Redes.md"),
        ("doc-3", "Manual-Seguridad-Planta.pdf"),
        ("doc-4", "Norma-Archivo-Interno.pdf"),
        ("doc-5", "Guia-Soporte-Equipos.pdf"),
        ("doc-6", "Procedimiento-Almacen.pdf"),
    ]
    chunks = [
        _chunk("doc-1", 0, "Especificaciones de Protocolo Monitoreo Sensores: vigencia 9 meses, muestreo cada 5 segundos.", 0.85, "Datos", "Protocolo-Monitoreo-Sensores.md"),
        _chunk("doc-1", 1, "Umbrales de alerta de sensores: presión máxima 120 bar y desconexión automática.", 0.81, "Umbrales", "Protocolo-Monitoreo-Sensores.md"),
        _chunk("doc-2", 0, "Especificaciones de Protocolo Monitoreo Redes: vigencia 12 meses, latencia máxima 20 ms.", 0.82, "Datos", "Protocolo-Monitoreo-Redes.md"),
        _chunk("doc-2", 1, "Umbrales de alerta de redes: conmutación redundante y respaldo automático.", 0.78, "Umbrales", "Protocolo-Monitoreo-Redes.md"),
        _chunk("doc-3", 0, "Normativa de seguridad en planta y uso de casco obligatorio para operarios.", 0.20, "Seguridad", "Manual-Seguridad-Planta.pdf"),
        _chunk("doc-4", 0, "Reglas de clasificación de expedientes y retención documental en depósito.", 0.18, "Archivo", "Norma-Archivo-Interno.pdf"),
        _chunk("doc-5", 0, "Mesa de soporte para restablecimiento de credenciales y configuración de red.", 0.15, "Soporte", "Guia-Soporte-Equipos.pdf"),
        _chunk("doc-6", 0, "Procedimiento de recepción de mercancía en almacén y conteo físico.", 0.12, "Almacén", "Procedimiento-Almacen.pdf"),
    ]

    repo = _LargeLibraryRepo(search_hits=chunks, all_chunks=chunks, authorized_docs=authorized_docs)
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=5, min_score=0.35)
    llm = _FakeLLMProvider()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    answer = chat.execute("Detállame las diferencias de cada protocolo de monitoreo", document_ids=[])
    assert answer.provider_status == "ok"
    docs_returned = {s.document_id for s in answer.sources}
    assert docs_returned == {"doc-1", "doc-2"}
    assert len(docs_returned) <= MAX_COMPARATIVE_DOCS


def test_catalog_query_lists_all_authorized_docs_separately_and_respects_pinned_document_ids():
    class _CatalogLLM:
        def __init__(self) -> None:
            self.calls: list[dict] = []

        def answer_with_context(self, question, context, history=None, mode="qa", catalog_documents=None) -> str:
            self.calls.append(
                {
                    "mode": mode,
                    "context": list(context),
                    "catalog_documents": list(catalog_documents or []),
                }
            )
            return "Catálogo verificado [Fuente 1]."

    class _CatalogRepo(_FakeVectorRepo):
        def __init__(self, all_chunks, authorized_docs):
            super().__init__(all_chunks, all_chunks)
            self._authorized_docs = authorized_docs

        def list_authorized_documents(self, limit=50):
            return self._authorized_docs[:limit]

    authorized_docs = [
        ("doc-beta", "Manual-Tecnico-Beta.md"),
        ("doc-alfa", "Documento-Operativo-Alfa.md"),
    ]
    all_chunks = [
        _chunk("doc-beta", 15, "Datos Generales: Régimen Continuo. Vigencia: 9 meses. Telemetría industrial.", 0.9, "Datos Generales", "Manual-Tecnico-Beta.md"),
        _chunk("doc-alfa", 1, "Datos Generales: Documento Operativo Alfa. Vigencia: 12 meses. Control logístico.", 0.9, "Datos Generales", "Documento-Operativo-Alfa.md"),
    ]
    repo = _CatalogRepo(all_chunks, authorized_docs)
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=5, min_score=0.35)
    llm = _CatalogLLM()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    global_answer = chat.execute("¿Sobre qué documentos tienes información?", document_ids=[])
    assert global_answer.provider_status == "ok"
    assert llm.calls[-1]["mode"] == "catalog"
    assert llm.calls[-1]["catalog_documents"] == [
        "Manual-Tecnico-Beta.md",
        "Documento-Operativo-Alfa.md",
    ]
    assert {src.document_id for src in global_answer.sources} == {"doc-beta", "doc-alfa"}

    pinned_answer = chat.execute("¿Qué documentos tienes cargados?", document_ids=["doc-alfa"])
    assert pinned_answer.provider_status == "ok"
    assert llm.calls[-1]["mode"] == "catalog"
    assert llm.calls[-1]["catalog_documents"] == ["Documento-Operativo-Alfa.md"]
    assert {src.document_id for src in pinned_answer.sources} == {"doc-alfa"}


def test_catalog_query_scales_cleanly_to_twenty_plus_documents():
    class _CatalogLLM:
        def __init__(self) -> None:
            self.last_catalog: list[str] = []
            self.last_mode: str = ""

        def answer_with_context(self, question, context, history=None, mode="qa", catalog_documents=None) -> str:
            self.last_mode = mode
            self.last_catalog = list(catalog_documents or [])
            return "Inventario completo."

    class _ManyDocsRepo(_FakeVectorRepo):
        def __init__(self, all_chunks, authorized_docs):
            super().__init__(all_chunks[:3], all_chunks)
            self._authorized_docs = authorized_docs

        def list_authorized_documents(self, limit=50):
            return self._authorized_docs[:limit]

    authorized_docs = [(f"doc-{i:02d}", f"Manual-{i:02d}.pdf") for i in range(1, 23)]
    all_chunks = [
        _chunk(f"doc-{i:02d}", 0, f"Resumen operativo del Manual {i:02d} con lineamientos vigentes y procedimientos.", 0.72, "Resumen", f"Manual-{i:02d}.pdf")
        for i in range(1, 23)
    ]
    repo = _ManyDocsRepo(all_chunks, authorized_docs)
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=5, min_score=0.35)
    llm = _CatalogLLM()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    answer = chat.execute("¿Qué manuales hay disponibles?", document_ids=[])
    assert answer.provider_status == "ok"
    assert llm.last_mode == "catalog"
    assert len(llm.last_catalog) == 22
    assert len(answer.sources) <= 12


def test_comparative_mode_prioritizes_structurally_dense_chunks_over_narrative_filler_and_scales_past_chunk_36():
    class _DeepComparativeRepo(_FakeVectorRepo):
        def __init__(self, search_hits, all_chunks, authorized_docs, structured_hits):
            super().__init__(search_hits, all_chunks)
            self._authorized_docs = authorized_docs
            self._structured_hits = structured_hits

        def list_authorized_documents(self, limit=24):
            return self._authorized_docs[:limit]

        def get_document_chunks(self, document_ids, limit_per_document):
            allowed = set(document_ids)
            return sorted(
                [c for c in self._all_chunks if c.document_id in allowed and c.chunk_index < limit_per_document],
                key=lambda c: (c.document_id, c.chunk_index),
            )

        def get_structured_chunks(self, document_ids, limit_per_document=6, query_text=None):
            allowed = set(document_ids)
            return [c for c in self._structured_hits if c.document_id in allowed][: limit_per_document * len(allowed)]

    # Doc 3 has 4 generic narrative paragraphs outranking semantics, while structured key:value data sits at chunk 25.
    doc3_narratives = [
        _chunk("doc-3", 2, "Introducción general a la organización con trayectoria sostenida en proyectos regionales complejos.", 0.87, "Introducción", "Especificacion_C.md"),
        _chunk("doc-3", 5, "Visión corporativa orientada a la colaboración continua entre equipos multidisciplinarios.", 0.85, "Visión", "Especificacion_C.md"),
        _chunk("doc-3", 8, "Principios generales de trabajo basados en mejora continua, calidad integral y acompañamiento.", 0.83, "Principios", "Especificacion_C.md"),
        _chunk("doc-3", 11, "Reconocimiento sectorial por buenas prácticas operativas en implementaciones recientes.", 0.81, "Contexto", "Especificacion_C.md"),
    ]
    doc3_structured = _chunk(
        "doc-3",
        25,
        "[Documento: Especificacion C | Sección: Datos Generales]\n"
        "Régimen: Remoto\nInicio: 2026-10\nVigencia: 12 meses\nCapacidad: 60 unidades\nCódigo: REG-20252202",
        0.0,
        "Datos Generales",
        "Especificacion_C.md",
    )

    # Doc 4 is a very long manual (>36 chunks) whose structured specifications sit at chunk 58 (rescued by get_structured_chunks).
    doc4_narratives = [
        _chunk("doc-4", 1, "Presentación general de lineamientos operativos para unidades técnicas distribuidas.", 0.84, "Presentación", "Protocolo_D.md"),
        _chunk("doc-4", 3, "Marco de referencia institucional para coordinación de equipos de mantenimiento.", 0.80, "Marco", "Protocolo_D.md"),
    ]
    doc4_deep_structured = _chunk(
        "doc-4",
        58,
        "[Documento: Protocolo D | Sección: Requisitos y Condiciones]\n"
        "| Parámetro | Valor |\n| --- | --- |\n| Vigencia | 18 meses |\n| Carga | 1500 horas |\n| Cuotas | 6 tramos |",
        0.0,
        "Requisitos y Condiciones",
        "Protocolo_D.md",
    )

    search_hits = [*doc3_narratives, *doc4_narratives]
    all_chunks = [*doc3_narratives, doc3_structured, *doc4_narratives, doc4_deep_structured]
    repo = _DeepComparativeRepo(
        search_hits=search_hits,
        all_chunks=all_chunks,
        authorized_docs=[
            ("doc-3", "Especificacion_C.md"),
            ("doc-4", "Protocolo_D.md"),
        ],
        structured_hits=[doc4_deep_structured],
    )
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=5, min_score=0.35)
    llm = _FakeLLMProvider()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    answer = chat.execute("Haz una tabla comparativa con los datos de cada documento", document_ids=[])
    assert answer.provider_status == "ok"
    doc3_indices = [s.chunk_index for s in answer.sources if s.document_id == "doc-3"]
    doc4_indices = [s.chunk_index for s in answer.sources if s.document_id == "doc-4"]

    assert 25 in doc3_indices
    assert 58 in doc4_indices
    assert len(answer.sources) <= MAX_COMPARATIVE_CONTEXT_CHUNKS
    assert sum(len(s.content) for s in answer.sources) <= MAX_COMPARATIVE_CONTEXT_CHARS


def test_focused_module_query_prunes_tangential_other_modules_while_general_query_keeps_cross_cutting_coverage():
    mod5 = "Documento Operativo Alfa > 5 OPERACIONES GENERALES Y CONTROL DE INVENTARIO"
    c32 = _chunk("doc-alfa", 32, "5 OPERACIONES GENERALES Y CONTROL DE INVENTARIO\nIntroducción general al módulo 5.", 0.90, mod5)
    c33 = _chunk("doc-alfa", 33, "1. Recepción directa desde proveedores homologados.", 0.0, f"{mod5} > 1. Recepción")
    c34 = _chunk("doc-alfa", 34, "2. Verificación de lotes y registro central.", 0.0, f"{mod5} > 2. Lotes")
    c35 = _chunk("doc-alfa", 35, "3.3. CONTROL DE INVENTARIO EN ANEXO EXTERNO\nBloque ajeno de otra sección.", 0.0, "3.3. CONTROL DE INVENTARIO")
    tangential = _chunk("doc-alfa", 80, "En el módulo 9 se menciona brevemente el control de inventario regional.", 0.65, "Documento Operativo Alfa > 9 LOGÍSTICA REGIONAL")
    other_doc = _chunk("doc-gamma", 33, "3.3. CONTROL DE INVENTARIO\nConteos cíclicos, conciliación diaria y alertas de stock.", 0.72, "3.3. CONTROL DE INVENTARIO", "Especificacion_C.md")

    repo = _FakeVectorRepo(
        search_hits=[c32, other_doc, tangential],
        all_chunks=[c32, c33, c34, c35, tangential, other_doc],
    )
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=5, min_score=0.35)
    llm = _FakeLLMProvider()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    focused = chat.execute("dame los temas del modulo OPERACIONES GENERALES Y CONTROL DE INVENTARIO")
    focused_pairs = {(s.document_id, s.chunk_index) for s in focused.sources}
    assert ("doc-alfa", 32) in focused_pairs
    assert ("doc-alfa", 33) in focused_pairs
    assert ("doc-alfa", 34) in focused_pairs
    assert ("doc-alfa", 35) not in focused_pairs
    assert ("doc-alfa", 80) not in focused_pairs
    assert ("doc-gamma", 33) not in focused_pairs

    general = chat.execute("¿Qué dicen los documentos sobre control de inventario?")
    general_docs = {s.document_id for s in general.sources}
    assert general_docs == {"doc-alfa", "doc-gamma"}
    assert any(s.document_id == "doc-alfa" and s.chunk_index == 80 for s in general.sources)


def test_multitopic_splitter_strips_document_title_and_never_splits_single_module_with_y():
    from app.application.chat.use_cases.ask_document_chat import _extract_multitopic_subqueries

    q1 = "¿Qué indica el Manual de Operaciones y Control Técnico sobre sus datos generales, la plataforma remota y el equipo responsable?"
    assert _extract_multitopic_subqueries(q1, "Manual de Operaciones y Control Técnico.md") == [
        "datos generales",
        "plataforma remota",
        "equipo responsable",
    ]

    q2 = "Dame los datos generales, la plataforma remota y el equipo responsable del Manual de Operaciones y Control Técnico"
    assert _extract_multitopic_subqueries(q2, "Manual de Operaciones y Control Técnico.md") == [
        "datos generales",
        "plataforma remota",
        "equipo responsable",
    ]

    q_module = "Dame los temas del módulo OPERACIONES GENERALES Y CONTROL DE INVENTARIO"
    assert _extract_multitopic_subqueries(q_module, "Documento-Operativo-Alfa.md") == []

    q_many = "¿Qué indica sobre datos generales, plataforma remota, equipo responsable, metodología y requisitos?"
    assert len(_extract_multitopic_subqueries(q_many, "Manual.md")) == 4


def test_multitopic_single_doc_query_batches_embeddings_and_recovers_all_requested_subtopics():
    class _BatchEmbeddingProvider:
        def __init__(self) -> None:
            self.batch_calls: list[list[str]] = []

        def embed_text(self, text: str) -> list[float]:
            return [1.0] + [0.0] * 383

        def embed_batch(self, texts: list[str]) -> list[list[float]]:
            self.batch_calls.append(list(texts))
            return [[1.0] + [0.0] * 383 for _ in texts]

    class _TopicAwareRepo(_FakeVectorRepo):
        def __init__(self, all_chunks, authorized_docs, structured_chunks):
            super().__init__(all_chunks, all_chunks)
            self._authorized_docs = authorized_docs
            self._structured_chunks = structured_chunks

        def list_authorized_documents(self, limit=50):
            return self._authorized_docs[:limit]

        def get_structured_chunks(self, document_ids, limit_per_document=6, query_text=None):
            allowed = set(document_ids)
            return [c for c in self._structured_chunks if c.document_id in allowed][:limit_per_document]

        def search_similar(
            self,
            query_vector,
            limit,
            min_score=0.0,
            document_ids=None,
            query_text=None,
            per_doc_limit=None,
        ):
            q = (query_text or "").lower()
            pool = self._all_chunks
            if document_ids:
                allowed = set(document_ids)
                pool = [c for c in pool if c.document_id in allowed]
            if "sobre sus datos generales" in q:
                return [c for c in pool if "plataforma" in c.content.lower()][:limit]
            if "datos generales" in q:
                return [c for c in pool if "datos generales" in c.content.lower()][:limit]
            if "plataforma" in q:
                return [c for c in pool if "plataforma" in c.content.lower()][:limit]
            if "equipo" in q:
                return [c for c in pool if "equipo" in c.content.lower()][:limit]
            return pool[:limit]

    c_plat = _chunk(
        "doc-gamma",
        14,
        "Plataforma Remota: consola digital disponible 24/7 con monitoreo continuo y alertas.",
        0.86,
        "Plataforma Remota",
        "Manual de Operaciones y Control Técnico.md",
    )
    c_datos = _chunk(
        "doc-gamma",
        25,
        "Datos Generales: Régimen: Remoto. Inicio: Octubre 2026. Vigencia: 12 meses, Código REG-20252202.",
        0.83,
        "Datos Generales",
        "Manual de Operaciones y Control Técnico.md",
    )
    c_equipo = _chunk(
        "doc-gamma",
        50,
        "Equipo Responsable: especialistas certificados en mantenimiento e instrumentación industrial.",
        0.81,
        "Responsable",
        "Manual de Operaciones y Control Técnico.md",
    )
    c_other = _chunk(
        "doc-beta",
        10,
        "Plataforma remota auxiliar de telemetría.",
        0.70,
        "Plataforma",
        "Manual-Tecnico-Beta.md",
    )

    embedder = _BatchEmbeddingProvider()
    repo = _TopicAwareRepo(
        all_chunks=[c_plat, c_datos, c_equipo, c_other],
        authorized_docs=[
            ("doc-gamma", "Manual de Operaciones y Control Técnico.md"),
            ("doc-beta", "Manual-Tecnico-Beta.md"),
        ],
        structured_chunks=[c_datos],
    )
    search = SearchSimilarChunks(embedder, repo, limit=5, min_score=0.35)
    llm = _FakeLLMProvider()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    answer = chat.execute(
        "¿Qué indica el Manual de Operaciones y Control Técnico sobre sus datos generales, la plataforma remota y el equipo responsable?",
        document_ids=[],
    )
    assert answer.provider_status == "ok"
    assert embedder.batch_calls == [["datos generales", "plataforma remota", "equipo responsable"]]

    returned_indices = [s.chunk_index for s in answer.sources]
    assert {s.document_id for s in answer.sources} == {"doc-gamma"}
    assert 14 in returned_indices
    assert 25 in returned_indices
    assert 50 in returned_indices
    assert len(answer.sources) <= MAX_EXPANDED_CONTEXT_CHUNKS
    assert sum(len(s.content) for s in answer.sources) <= MAX_EXPANDED_CONTEXT_CHARS


def test_comparative_and_selection_across_four_plus_docs_uses_profiles_rescues_displaced_doc_and_respects_chips():
    from app.domain.embeddings import DocumentProfileRecord

    class _ProfileCapturingLLM:
        def __init__(self) -> None:
            self.calls: list[dict] = []

        def answer_with_context(
            self,
            question,
            context,
            history=None,
            mode="qa",
            catalog_documents=None,
            document_profiles=None,
        ) -> str:
            self.calls.append(
                {
                    "mode": mode,
                    "context": list(context),
                    "catalog_documents": list(catalog_documents or []),
                    "document_profiles": list(document_profiles or []),
                }
            )
            return "Evaluación completada [Fuente 1]."

    class _ProfileRepo(_FakeVectorRepo):
        def __init__(self, search_hits, all_chunks, authorized_docs, profiles):
            super().__init__(search_hits, all_chunks)
            self._authorized_docs = authorized_docs
            self._profiles = profiles

        def list_authorized_documents(self, limit=50):
            return self._authorized_docs[:limit]

        def get_document_profiles(self, document_ids=None, limit=50):
            if document_ids:
                allowed = set(document_ids)
                return [p for p in self._profiles if p.document_id in allowed][:limit]
            return self._profiles[:limit]

        def get_structured_chunks(self, document_ids, limit_per_document=6, query_text=None):
            allowed = set(document_ids)
            return [c for c in self._all_chunks if c.document_id in allowed and ":" in c.content][: limit_per_document * len(allowed)]

    authorized_docs = [
        ("doc-a", "Documento_A.md"),
        ("doc-b", "Manual_B.md"),
        ("doc-c", "Procedimiento_C.md"),
        ("doc-d", "Especificacion_D.md"),
        ("doc-e", "Protocolo_E.md"),
    ]
    # Note: doc-d has NO hit in search_hits (its key facts at chunk 42 were displaced by long lists),
    # yet its saved document_profile matches the selection criteria and its chunk 42 is verifiable via get_structured_chunks!
    search_hits = [
        _chunk("doc-a", 1, "Plazo: 45 días. Soporte: 8x5. Garantía: 12 meses.", 0.85, "Condiciones", "Documento_A.md"),
        _chunk("doc-b", 2, "Plazo: 20 días. Soporte: 24/7. Garantía: 12 meses.", 0.82, "Condiciones", "Manual_B.md"),
        _chunk("doc-c", 3, "Plazo: 25 días. Soporte: 8x5. Garantía: 6 meses.", 0.78, "Condiciones", "Procedimiento_C.md"),
        _chunk("doc-e", 4, "Plazo: 35 días. Soporte: 24/7. Garantía: 18 meses.", 0.74, "Condiciones", "Protocolo_E.md"),
    ]
    doc_d_deep_chunk = _chunk(
        "doc-d",
        42,
        "Especificaciones técnicas:\nPlazo: 15 días\nSoporte: 24/7\nGarantía: 24 meses",
        0.0,
        "Datos Generales",
        "Especificacion_D.md",
    )
    all_chunks = [*search_hits, doc_d_deep_chunk]
    profiles = [
        DocumentProfileRecord("doc-a", "Documento_A.md", {"schema_version": 1, "official_title": "Documento A", "document_type": "manual", "executive_summary": "Manual estándar.", "key_attributes": {"Plazo": "45 días", "Soporte": "8x5", "Garantía": "12 meses"}, "main_sections": ["1. Condiciones"]}),
        DocumentProfileRecord("doc-b", "Manual_B.md", {"schema_version": 1, "official_title": "Manual B", "document_type": "manual", "executive_summary": "Manual rápido.", "key_attributes": {"Plazo": "20 días", "Soporte": "24/7", "Garantía": "12 meses"}, "main_sections": ["1. Condiciones"]}),
        DocumentProfileRecord("doc-c", "Procedimiento_C.md", {"schema_version": 1, "official_title": "Procedimiento C", "document_type": "procedimiento", "executive_summary": "Procedimiento base.", "key_attributes": {"Plazo": "25 días", "Soporte": "8x5", "Garantía": "6 meses"}, "main_sections": ["1. Condiciones"]}),
        DocumentProfileRecord("doc-d", "Especificacion_D.md", {"schema_version": 1, "official_title": "Especificación D", "document_type": "ficha informativa", "executive_summary": "Especificación de alta disponibilidad.", "key_attributes": {"Plazo": "15 días", "Soporte": "24/7", "Garantía": "24 meses"}, "main_sections": ["Datos Generales"]}),
        # doc-e intentionally has NO saved profile (simulates backward compatibility with NULL document_profile).
    ]

    repo = _ProfileRepo(search_hits=search_hits, all_chunks=all_chunks, authorized_docs=authorized_docs, profiles=profiles)
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=5, min_score=0.35)
    llm = _ProfileCapturingLLM()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    # 1. Global scope ("Todos los documentos"): evaluates all 5 documents, rescues displaced doc-d + verifiable chunk 42,
    #    and gracefully handles doc-e without a saved profile!
    global_ans = chat.execute(
        "Necesito elegir una opción bajo tres requisitos: plazo menor a 30 días, soporte 24/7 y garantía de 12 meses. ¿Cuál cumple?",
        document_ids=[],
    )
    assert global_ans.provider_status == "ok"
    assert llm.calls[-1]["mode"] == "evaluation"
    docs_in_sources = {s.document_id for s in global_ans.sources}
    assert docs_in_sources == {"doc-a", "doc-b", "doc-c", "doc-d", "doc-e"}
    assert any(s.document_id == "doc-d" and s.chunk_index == 42 for s in global_ans.sources)
    profile_doc_ids = {p.document_id for p in llm.calls[-1]["document_profiles"]}
    assert profile_doc_ids == {"doc-a", "doc-b", "doc-c", "doc-d"}
    assert len(global_ans.sources) <= MAX_COMPARATIVE_CONTEXT_CHUNKS
    assert sum(len(s.content) for s in global_ans.sources) <= MAX_COMPARATIVE_CONTEXT_CHARS

    # 2. Strict pinned chips (document_ids): MUST exclude doc-c, doc-d, doc-e from both sources and document_profiles!
    pinned_ans = chat.execute(
        "Compara estas opciones en una tabla compacta",
        document_ids=["doc-a", "doc-b"],
    )
    assert pinned_ans.provider_status == "ok"
    assert llm.calls[-1]["mode"] == "comparative"
    assert {s.document_id for s in pinned_ans.sources} == {"doc-a", "doc-b"}
    assert {p.document_id for p in llm.calls[-1]["document_profiles"]} == {"doc-a", "doc-b"}

    # 3. Catalog mode with chips also injects ONLY profiles of pinned documents.
    cat_ans = chat.execute("¿Qué documentos tienes cargados?", document_ids=["doc-d"])
    assert cat_ans.provider_status == "ok"
    assert llm.calls[-1]["mode"] == "catalog"
    assert llm.calls[-1]["catalog_documents"] == ["Especificacion_D.md"]
    assert [p.document_id for p in llm.calls[-1]["document_profiles"]] == ["doc-d"]
