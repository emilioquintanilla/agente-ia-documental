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


def test_anti_noise_deprioritizes_empty_dividers_and_general_toc_without_penalizing_operational_lists():
    from app.application.chat.use_cases.ask_document_chat import _is_low_substance_chunk

    divider = _chunk(
        "doc-ia",
        3,
        "[Documento: Máster en IA Financiera y Análisis de Datos | Sección: 10/ Datos Clave del Programa]\n"
        "10/ Datos Clave del Programa\nMáster en IA Financiera y Análisis de Datos",
        0.86,
        "10/ Datos Clave del Programa",
        "Máster-en-IA-Financiera-y-Análisis-de-Datos.md",
    )
    toc = _chunk(
        "doc-ia",
        1,
        "Índice\n01/ Bienvenida\n02/ Programa\n03/ Metodología\n10/ Datos Clave del Programa",
        0.84,
        "Índice",
        "Máster-en-IA-Financiera-y-Análisis-de-Datos.md",
    )
    real_datos_clave = _chunk(
        "doc-ia",
        15,
        "[Documento: Máster en IA Financiera y Análisis de Datos | Sección: Datos Clave]\n"
        "Modalidad: ONLINE. Comienzo del Máster: Septiembre 2026. Duración: 9 meses. "
        "Acceso al PDDI y acompañamiento con tutores financieros especializados en IA aplicada.",
        0.79,
        "Datos Clave",
        "Máster-en-IA-Financiera-y-Análisis-de-Datos.md",
    )
    operational_list = _chunk(
        "doc-fin",
        33,
        "[Documento: Finanzas y Dirección Financiera | Sección: 5 FINANCIACIÓN ALTERNATIVA]\n"
        "1. Verificar solvencia y flujo de caja operativo.\n"
        "2. Evaluar emisión de pagarés en el MARF.\n"
        "3. Contrastar condiciones con líneas de crédito bancarias.\n"
        "4. Presentar informe al comité financiero.",
        0.80,
        "5 FINANCIACIÓN ALTERNATIVA",
        "Finanzas-y-Dirección-Financiera.md",
    )

    assert _is_low_substance_chunk(divider) is True
    assert _is_low_substance_chunk(toc) is True
    assert _is_low_substance_chunk(real_datos_clave) is False
    # Numbered operational / subtopic lists MUST NEVER be penalized as TOC/noise!
    assert _is_low_substance_chunk(operational_list) is False

    repo = _FakeVectorRepo(
        search_hits=[divider, toc, real_datos_clave],
        all_chunks=[toc, divider, real_datos_clave],
    )
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=1, min_score=0.35)
    llm = _FakeLLMProvider()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    answer = chat.execute("¿Cuáles son los datos clave del máster de IA?")
    assert answer.provider_status == "ok"
    assert answer.sources[0].chunk_index == 15


def test_comparative_technical_sheet_mode_returns_balanced_substantive_chunks_within_conservative_groq_budget():
    from app.application.chat.use_cases.ask_document_chat import (
        MAX_COMPARATIVE_CONTEXT_CHARS,
        MAX_COMPARATIVE_CONTEXT_CHUNKS,
    )

    class _AuthorizedVectorRepo(_FakeVectorRepo):
        def __init__(self, search_hits, all_chunks, authorized_docs):
            super().__init__(search_hits, all_chunks)
            self._authorized_docs = authorized_docs

        def list_authorized_documents(self, limit=24):
            return self._authorized_docs[:limit]

    ia_divider = _chunk(
        "doc-ia",
        3,
        "10/ Datos Clave del Programa\nMáster en IA Financiera y Análisis de Datos",
        0.88,
        "10/ Datos Clave del Programa",
        "Máster-en-IA-Financiera-y-Análisis-de-Datos.md",
    )
    ia_chunks = [
        ia_divider,
        _chunk("doc-ia", 15, "Datos Clave: Modalidad ONLINE. Comienzo: Septiembre 2026. Duración: 9 meses. Acceso al PDDI y proyectos prácticos en Python financiero.", 0.80, "Datos Clave", "Máster-en-IA-Financiera-y-Análisis-de-Datos.md"),
        _chunk("doc-ia", 2, "Objetivos del programa: capacitar en inteligencia artificial aplicada a banca, riesgos, forecasting y analítica avanzada de datos financieros.", 0.77, "Objetivos", "Máster-en-IA-Financiera-y-Análisis-de-Datos.md"),
        _chunk("doc-ia", 8, "Metodología: clases en directo, casos reales con LLMs financieros, mentoría individual y proyecto fin de máster aplicado.", 0.74, "Metodología", "Máster-en-IA-Financiera-y-Análisis-de-Datos.md"),
        _chunk("doc-ia", 12, "Plan de estudios: 10 módulos especializados en machine learning financiero, valoración cuantitativa y automatización de reporting.", 0.72, "Plan de Estudios", "Máster-en-IA-Financiera-y-Análisis-de-Datos.md"),
    ]
    fin_chunks = [
        _chunk("doc-fin", 1, "Datos Clave del Máster en Finanzas y Dirección Financiera: Modalidad Online y Presencial. Duración: 12 meses. Titulación propia de dirección financiera.", 0.79, "Datos Clave", "Finanzas-y-Dirección-Financiera.md"),
        _chunk("doc-fin", 4, "Dirigido a directores financieros, controllers y analistas que buscan liderar decisiones de inversión, financiación corporativa y tesorería.", 0.75, "Dirigido a", "Finanzas-y-Dirección-Financiera.md"),
        _chunk("doc-fin", 9, "Estructura del programa: 12 módulos que cubren valoración de empresas, fusiones y adquisiciones, gobierno corporativo y control de gestión.", 0.73, "Estructura", "Finanzas-y-Dirección-Financiera.md"),
        _chunk("doc-fin", 14, "Metodología práctica basada en el método del caso, simuladores financieros corporativos y resolución de operaciones reales de M&A.", 0.71, "Metodología", "Finanzas-y-Dirección-Financiera.md"),
    ]

    all_chunks = [*ia_chunks, *fin_chunks]
    repo = _AuthorizedVectorRepo(
        search_hits=all_chunks,
        all_chunks=all_chunks,
        authorized_docs=[
            ("doc-ia", "Máster-en-IA-Financiera-y-Análisis-de-Datos.md"),
            ("doc-fin", "Finanzas-y-Dirección-Financiera.md"),
        ],
    )
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=5, min_score=0.35)
    llm = _FakeLLMProvider()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    answer = chat.execute("Realizar una ficha técnica de cada máster", document_ids=[])
    assert answer.provider_status == "ok"

    ia_sources = [s for s in answer.sources if s.document_id == "doc-ia"]
    fin_sources = [s for s in answer.sources if s.document_id == "doc-fin"]
    assert len(ia_sources) >= 4
    assert len(fin_sources) >= 4
    # Real Datos Clave (chunk 15) MUST be included and the empty 125-char divider (chunk 3) must NOT crowd out substantive chunks.
    assert any(s.chunk_index == 15 for s in ia_sources)
    assert len(answer.sources) <= MAX_COMPARATIVE_CONTEXT_CHUNKS
    assert sum(len(s.content) for s in answer.sources) <= MAX_COMPARATIVE_CONTEXT_CHARS
    assert len({s.chunk_id for s in answer.sources}) == len(answer.sources)


def test_comparative_mode_with_more_than_four_documents_filters_top_relevant_by_similarity_and_title():
    from app.application.chat.use_cases.ask_document_chat import MAX_COMPARATIVE_DOCS

    class _LargeLibraryRepo(_FakeVectorRepo):
        def __init__(self, search_hits, all_chunks, authorized_docs):
            super().__init__(search_hits, all_chunks)
            self._authorized_docs = authorized_docs

        def list_authorized_documents(self, limit=24):
            return self._authorized_docs[:limit]

    authorized_docs = [
        ("doc-1", "Master-IA-Financiera.md"),
        ("doc-2", "Master-Direccion-Financiera.md"),
        ("doc-3", "Manual-Seguridad-Industrial.pdf"),
        ("doc-4", "Politica-Vacaciones-RRHH.pdf"),
        ("doc-5", "Guia-Soporte-TI.pdf"),
        ("doc-6", "Protocolo-Logistica.pdf"),
    ]
    chunks = [
        _chunk("doc-1", 0, "Datos Clave del Máster en IA Financiera: duración 9 meses, modalidad online, enfoque en analítica.", 0.85, "Datos Clave", "Master-IA-Financiera.md"),
        _chunk("doc-1", 1, "Plan de estudios de IA Financiera: modelos predictivos, riesgo crediticio y automatización.", 0.81, "Plan", "Master-IA-Financiera.md"),
        _chunk("doc-2", 0, "Datos Clave del Máster en Dirección Financiera: duración 12 meses, enfoque en tesorería y M&A.", 0.82, "Datos Clave", "Master-Direccion-Financiera.md"),
        _chunk("doc-2", 1, "Plan de estudios de Dirección Financiera: valoración, financiación alternativa y gobierno corporativo.", 0.78, "Plan", "Master-Direccion-Financiera.md"),
        _chunk("doc-3", 0, "Normativa de seguridad industrial en planta y uso de casco obligatorio para operarios.", 0.20, "Seguridad", "Manual-Seguridad-Industrial.pdf"),
        _chunk("doc-4", 0, "Calendario de vacaciones anuales y solicitud de permisos retribuidos del personal.", 0.18, "Vacaciones", "Politica-Vacaciones-RRHH.pdf"),
        _chunk("doc-5", 0, "Mesa de ayuda TI para restablecimiento de contraseñas y configuración de VPN.", 0.15, "Soporte", "Guia-Soporte-TI.pdf"),
        _chunk("doc-6", 0, "Procedimiento de recepción de mercancía en almacén y control de inventario.", 0.12, "Logística", "Protocolo-Logistica.pdf"),
    ]

    repo = _LargeLibraryRepo(search_hits=chunks, all_chunks=chunks, authorized_docs=authorized_docs)
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=5, min_score=0.35)
    llm = _FakeLLMProvider()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    answer = chat.execute("Detállame las diferencias de cada máster financiero", document_ids=[])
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
        ("doc-ia", "Máster-en-IA-Financiera-y-Análisis-de-Datos.md"),
        ("doc-fin", "Finanzas-y-Dirección-Financiera.md"),
    ]
    all_chunks = [
        _chunk("doc-ia", 15, "Datos Clave: Modalidad ONLINE. Duración: 9 meses. Inteligencia artificial financiera.", 0.9, "Datos Clave", "Máster-en-IA-Financiera-y-Análisis-de-Datos.md"),
        _chunk("doc-fin", 1, "Datos Clave: Máster en Finanzas y Dirección Financiera. Duración: 12 meses. Finanzas corporativas.", 0.9, "Datos Clave", "Finanzas-y-Dirección-Financiera.md"),
    ]
    repo = _CatalogRepo(all_chunks, authorized_docs)
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=5, min_score=0.35)
    llm = _CatalogLLM()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    # 1. Global scope ("Todos los documentos"): both documents appear in separate catalog_documents!
    global_answer = chat.execute("¿De qué máster o maestrías tienes información?", document_ids=[])
    assert global_answer.provider_status == "ok"
    assert llm.calls[-1]["mode"] == "catalog"
    assert llm.calls[-1]["catalog_documents"] == [
        "Máster-en-IA-Financiera-y-Análisis-de-Datos.md",
        "Finanzas-y-Dirección-Financiera.md",
    ]
    assert {src.document_id for src in global_answer.sources} == {"doc-ia", "doc-fin"}

    # 2. Pinned scope (chips): catalog MUST be restricted strictly to selected document_ids!
    pinned_answer = chat.execute("¿Qué documentos tienes cargados?", document_ids=["doc-fin"])
    assert pinned_answer.provider_status == "ok"
    assert llm.calls[-1]["mode"] == "catalog"
    assert llm.calls[-1]["catalog_documents"] == ["Finanzas-y-Dirección-Financiera.md"]
    assert {src.document_id for src in pinned_answer.sources} == {"doc-fin"}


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
        _chunk(f"doc-{i:02d}", 0, f"Resumen operativo del Manual {i:02d} con lineamientos vigentes y procedimientos clave.", 0.72, "Resumen", f"Manual-{i:02d}.pdf")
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
    # Context chunks stay compact and verifiable (not 22 full chunks).
    assert len(answer.sources) <= 12


def test_comparative_mode_prioritizes_hard_data_over_promotional_pages_and_scales_past_chunk_36():
    from app.application.chat.use_cases.ask_document_chat import (
        MAX_COMPARATIVE_CONTEXT_CHARS,
        MAX_COMPARATIVE_CONTEXT_CHUNKS,
    )

    class _DeepComparativeRepo(_FakeVectorRepo):
        def __init__(self, search_hits, all_chunks, authorized_docs, key_fact_hits):
            super().__init__(search_hits, all_chunks)
            self._authorized_docs = authorized_docs
            self._key_fact_hits = key_fact_hits

        def list_authorized_documents(self, limit=24):
            return self._authorized_docs[:limit]

        def get_document_chunks(self, document_ids, limit_per_document):
            allowed = set(document_ids)
            return sorted(
                [c for c in self._all_chunks if c.document_id in allowed and c.chunk_index < limit_per_document],
                key=lambda c: c.chunk_index,
            )

        def get_key_fact_chunks(self, document_ids, limit_per_document=6):
            allowed = set(document_ids)
            return [c for c in self._key_fact_hits if c.document_id in allowed][:limit_per_document]

    # Doc 3 mimics Máster en Finanzas y Mercados Financieros: 4 promotional hits outrank semantics,
    # while real Datos Clave sits at chunk_index=25 (reached by 36-chunk scan).
    doc3_promos = [
        _chunk("doc-3", 2, "¿Quiénes somos? En EUDE Business School formamos líderes globales con visión internacional desde hace más de dos décadas.", 0.87, "¿Quiénes somos?", "Máster-Mercados.md"),
        _chunk("doc-3", 5, "Experiencia EUDE: red internacional de antiguos alumnos, eventos de networking y testimonios de egresados exitosos.", 0.85, "Experiencia EUDE", "Máster-Mercados.md"),
        _chunk("doc-3", 8, "Nuestros pilares educativos se basan en la excelencia académica, la innovación continua y el acompañamiento personalizado.", 0.83, "Nuestros Pilares", "Máster-Mercados.md"),
        _chunk("doc-3", 11, "Top Ranking Internacional FSO: reconocimiento destacado entre las mejores escuelas de negocios de habla hispana.", 0.81, "Rankings", "Máster-Mercados.md"),
    ]
    doc3_datos_clave = _chunk(
        "doc-3",
        25,
        "[Documento: Máster Mercados | Sección: Datos Clave]\n"
        "Datos Clave: Modalidad ONLINE. Comienzo: Octubre 2026. Duración: 12 meses, 60 ECTS, RVOE 20252202. Requisitos: titulación universitaria.",
        0.0,
        "Datos Clave",
        "Máster-Mercados.md",
    )

    # Doc 4 is a very long manual (>36 chunks) whose Requisitos y Condiciones sit at chunk_index=58 (rescued by get_key_fact_chunks).
    doc4_promos = [
        _chunk("doc-4", 1, "Sobre nosotros y nuestra historia institucional en formación financiera ejecutiva para empresas de todo el mundo.", 0.84, "Sobre nosotros", "Máster-Extenso.md"),
        _chunk("doc-4", 3, "Por qué elegirnos: comunidad global de egresados y reconocimientos internacionales en formación superior.", 0.80, "Por qué elegirnos", "Máster-Extenso.md"),
    ]
    doc4_deep_key_facts = _chunk(
        "doc-4",
        58,
        "[Documento: Máster Extenso | Sección: Requisitos y Condiciones]\n"
        "Requisitos y condiciones: Duración 18 meses, 1500 horas, 90 créditos ECTS, plazo de inscripción hasta noviembre y modalidades de pago en 6 cuotas.",
        0.0,
        "Requisitos y Condiciones",
        "Máster-Extenso.md",
    )

    search_hits = [*doc3_promos, *doc4_promos]
    all_chunks = [*doc3_promos, doc3_datos_clave, *doc4_promos, doc4_deep_key_facts]
    repo = _DeepComparativeRepo(
        search_hits=search_hits,
        all_chunks=all_chunks,
        authorized_docs=[
            ("doc-3", "Máster-Mercados.md"),
            ("doc-4", "Máster-Extenso.md"),
        ],
        key_fact_hits=[doc4_deep_key_facts],
    )
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=5, min_score=0.35)
    llm = _FakeLLMProvider()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    answer = chat.execute("Haz una tabla comparativa y ficha técnica de cada máster", document_ids=[])
    assert answer.provider_status == "ok"
    doc3_indices = [s.chunk_index for s in answer.sources if s.document_id == "doc-3"]
    doc4_indices = [s.chunk_index for s in answer.sources if s.document_id == "doc-4"]

    # Chunk 25 (Datos Clave) MUST beat the 4 promotional pages in doc-3!
    assert 25 in doc3_indices
    # Chunk 58 (beyond chunk 36) MUST be rescued via get_key_fact_chunks in doc-4!
    assert 58 in doc4_indices
    assert len(answer.sources) <= MAX_COMPARATIVE_CONTEXT_CHUNKS
    assert sum(len(s.content) for s in answer.sources) <= MAX_COMPARATIVE_CONTEXT_CHARS


def test_focused_module_query_prunes_tangential_other_modules_while_general_query_keeps_cross_cutting_coverage():
    mod5 = "Finanzas y Dirección Financiera > 5 FINANCIACIÓN ALTERNATIVA Y GESTIÓN DE TESORERÍA"
    c32 = _chunk("doc-fin", 32, "5 FINANCIACIÓN ALTERNATIVA Y GESTIÓN DE TESORERÍA\nIntroducción general al módulo 5.", 0.90, mod5)
    c33 = _chunk("doc-fin", 33, "1. Financiación obtenida directamente de los inversores.", 0.0, f"{mod5} > 1. Financiación")
    c34 = _chunk("doc-fin", 34, "2. Financiación bancaria y pagarés en el MARF.", 0.0, f"{mod5} > 2. MARF")
    c35 = _chunk("doc-fin", 35, "3.3. GESTIÓN DE TESORERÍA EN OTRO PROGRAMA\nBloque ajeno de otro módulo.", 0.0, "3.3. GESTIÓN DE TESORERÍA")
    tangential = _chunk("doc-fin", 80, "En el módulo 9 se menciona brevemente la gestión de tesorería internacional.", 0.65, "Finanzas y Dirección Financiera > 9 FINANZAS INTERNACIONALES")
    other_doc = _chunk("doc-mercados", 33, "3.3. GESTIÓN DE TESORERÍA\nPrevisiones de caja, cash pooling y riesgo cambiario.", 0.72, "3.3. GESTIÓN DE TESORERÍA", "Máster-Mercados.md")

    repo = _FakeVectorRepo(
        search_hits=[c32, other_doc, tangential],
        all_chunks=[c32, c33, c34, c35, tangential, other_doc],
    )
    search = SearchSimilarChunks(_FakeEmbeddingProvider(), repo, limit=5, min_score=0.35)
    llm = _FakeLLMProvider()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    # 1. Focused module query: MUST prune tangential Module 9 & other_doc and NEVER cross into 3.3.
    focused = chat.execute("dame los temas del modulo FINANCIACIÓN ALTERNATIVA Y GESTIÓN DE TESORERÍA")
    focused_pairs = {(s.document_id, s.chunk_index) for s in focused.sources}
    assert ("doc-fin", 32) in focused_pairs
    assert ("doc-fin", 33) in focused_pairs
    assert ("doc-fin", 34) in focused_pairs
    assert ("doc-fin", 35) not in focused_pairs
    assert ("doc-fin", 80) not in focused_pairs
    assert ("doc-mercados", 33) not in focused_pairs

    # 2. General cross-cutting topic query: MUST preserve coverage across both documents/modules!
    general = chat.execute("¿Qué dicen los documentos sobre gestión de tesorería?")
    general_docs = {s.document_id for s in general.sources}
    assert general_docs == {"doc-fin", "doc-mercados"}
    assert any(s.document_id == "doc-fin" and s.chunk_index == 80 for s in general.sources)


def test_multitopic_splitter_strips_document_title_and_never_splits_single_module_with_y():
    from app.application.chat.use_cases.ask_document_chat import _extract_multitopic_subqueries

    # Compound query naming a document whose own title contains "y":
    q1 = "¿Qué indica el Máster en Finanzas y Mercados Financieros sobre sus datos clave, el campus virtual y el perfil docente?"
    assert _extract_multitopic_subqueries(q1, "Máster en Finanzas y Mercados Financieros.md") == [
        "datos clave",
        "campus virtual",
        "perfil docente",
    ]

    # Document title placed at the end (no "sobre"):
    q2 = "Dame los datos clave, el campus virtual y el perfil docente del Máster en Finanzas y Mercados Financieros"
    assert _extract_multitopic_subqueries(q2, "Máster en Finanzas y Mercados Financieros.md") == [
        "datos clave",
        "campus virtual",
        "perfil docente",
    ]

    # Single module containing "y" in its title MUST NOT split:
    q_module = "Dame los temas del módulo FINANCIACIÓN ALTERNATIVA Y GESTIÓN DE TESORERÍA"
    assert _extract_multitopic_subqueries(q_module, "Finanzas-y-Dirección-Financiera.md") == []

    # Capped at 4 subtopics maximum:
    q_many = "¿Qué indica sobre datos clave, campus virtual, perfil docente, metodología y titulación?"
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
        def __init__(self, all_chunks, authorized_docs, key_fact_chunks):
            super().__init__(all_chunks, all_chunks)
            self._authorized_docs = authorized_docs
            self._key_fact_chunks = key_fact_chunks

        def list_authorized_documents(self, limit=50):
            return self._authorized_docs[:limit]

        def get_key_fact_chunks(self, document_ids, limit_per_document=6):
            allowed = set(document_ids)
            return [c for c in self._key_fact_chunks if c.document_id in allowed][:limit_per_document]

        def search_similar(self, query_vector, limit, min_score=0.0, document_ids=None, query_text=None):
            q = (query_text or "").lower()
            pool = self._all_chunks
            if document_ids:
                allowed = set(document_ids)
                pool = [c for c in pool if c.document_id in allowed]
            # Simulate full compound query skewing purely toward campus virtual,
            # while focused subtopic queries hit their respective sections.
            if "sobre sus datos clave" in q:
                return [c for c in pool if "campus" in c.content.lower()][:limit]
            if "datos clave" in q:
                return [c for c in pool if "datos clave" in c.content.lower()][:limit]
            if "campus" in q:
                return [c for c in pool if "campus" in c.content.lower()][:limit]
            if "docente" in q:
                return [c for c in pool if "docente" in c.content.lower()][:limit]
            return pool[:limit]

    c_campus = _chunk("doc-mercados", 14, "Campus Virtual EUDE: plataforma online 24/7 con casos prácticos y sesiones en vivo.", 0.86, "Campus Virtual", "Máster en Finanzas y Mercados Financieros.md")
    c_datos = _chunk("doc-mercados", 25, "Datos Clave: Modalidad ONLINE. Comienzo: Octubre 2026. Duración: 12 meses, 60 ECTS, RVOE 20252202.", 0.83, "Datos Clave", "Máster en Finanzas y Mercados Financieros.md")
    c_docente = _chunk("doc-mercados", 50, "Perfil Docente: claustro formado por directivos financieros y gestores de fondos en activo.", 0.81, "Docente", "Máster en Finanzas y Mercados Financieros.md")
    c_other = _chunk("doc-ia", 10, "Campus virtual de IA aplicada a datos.", 0.70, "Campus", "Máster-en-IA-Financiera-y-Análisis-de-Datos.md")

    embedder = _BatchEmbeddingProvider()
    repo = _TopicAwareRepo(
        all_chunks=[c_campus, c_datos, c_docente, c_other],
        authorized_docs=[
            ("doc-mercados", "Máster en Finanzas y Mercados Financieros.md"),
            ("doc-ia", "Máster-en-IA-Financiera-y-Análisis-de-Datos.md"),
        ],
        key_fact_chunks=[c_datos],
    )
    search = SearchSimilarChunks(embedder, repo, limit=5, min_score=0.35)
    llm = _FakeLLMProvider()
    chat = AskDocumentChat(search, llm, min_similarity_score=0.35)

    answer = chat.execute(
        "¿Qué indica el Máster en Finanzas y Mercados Financieros sobre sus datos clave, el campus virtual y el perfil docente?",
        document_ids=[],
    )
    assert answer.provider_status == "ok"
    # Subtopics embedded in ONE single CPU batch call!
    assert embedder.batch_calls == [["datos clave", "campus virtual", "perfil docente"]]

    returned_indices = [s.chunk_index for s in answer.sources]
    assert {s.document_id for s in answer.sources} == {"doc-mercados"}
    assert 14 in returned_indices  # Campus Virtual
    assert 25 in returned_indices  # Datos Clave
    assert 50 in returned_indices  # Perfil Docente
    assert len(answer.sources) <= MAX_EXPANDED_CONTEXT_CHUNKS
    assert sum(len(s.content) for s in answer.sources) <= MAX_EXPANDED_CONTEXT_CHARS


