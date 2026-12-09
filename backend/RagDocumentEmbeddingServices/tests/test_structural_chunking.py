from app.application.embeddings.use_cases.create_document_embeddings import CreateDocumentEmbeddings

VECTOR = [1.0] + [0.0] * 383


class _RecordingProvider:
    def embed_batch(self, texts):
        return [VECTOR] * len(texts)


class _RecordingRepository:
    def __init__(self):
        self.chunks = []

    def replace_document_chunks(self, **kwargs):
        self.chunks = kwargs["chunks"]


def test_pdf_page_markers_become_structured_metadata_without_polluting_chunks():
    repo = _RecordingRepository()
    creator = CreateDocumentEmbeddings(_RecordingProvider(), repo, chunk_size=300, chunk_overlap=40, embedding_model="e5")
    text = (
        "[page 1]\n# Resumen ejecutivo\n\nEl plazo del contrato es de 45 dias calendario.\n\n"
        "[page 2]\n## Acuerdos\n\nLa retencion de originales es de 180 dias."
    )
    chunks = creator.execute("doc-pdf", text, metadata={"tenant_id": "t1"})
    assert len(chunks) == 2

    assert chunks[0].metadata == {"tenant_id": "t1", "page": 1, "section": "Resumen ejecutivo"}
    assert "[page 1]" not in chunks[0].content
    assert "45 dias" in chunks[0].content

    assert chunks[1].metadata == {"tenant_id": "t1", "page": 2, "section": "Resumen ejecutivo > Acuerdos"}
    assert "[page 2]" not in chunks[1].content
    assert "[Sección: Resumen ejecutivo > Acuerdos]" in chunks[1].content
    assert "180 dias" in chunks[1].content


def test_sentence_and_section_boundaries_avoid_mid_sentence_splits():
    repo = _RecordingRepository()
    creator = CreateDocumentEmbeddings(_RecordingProvider(), repo, chunk_size=140, chunk_overlap=25, embedding_model="e5")
    text = (
        "Primera oracion completa sobre politicas de archivo documental. "
        "Segunda oracion completa sobre validacion de permisos multiempresa. "
        "Tercera oracion completa sobre generacion de embeddings locales en CPU."
    )
    chunks = creator.execute("doc-sentences", text)
    assert len(chunks) >= 2
    assert all(len(chunk.content) <= 140 for chunk in chunks)
    # First chunk ends cleanly at a sentence boundary.
    assert chunks[0].content.endswith(".")


def test_markdown_headings_split_sections_and_preserve_hierarchical_section_metadata():
    repo = _RecordingRepository()
    creator = CreateDocumentEmbeddings(_RecordingProvider(), repo, chunk_size=400, chunk_overlap=50, embedding_model="e5")
    text = (
        "# Acta Comite\n\n"
        "Resumen inicial de operaciones sinteticas.\n\n"
        "## Decisiones\n\n"
        "DEC-01 migrar a HNSW.\n\n"
        "## Glosario\n\n"
        "Recall@K mide fragmentos relevantes."
    )
    chunks = creator.execute("doc-md", text)
    sections = [chunk.metadata["section"] for chunk in chunks]
    assert sections == ["Acta Comite", "Acta Comite > Decisiones", "Acta Comite > Glosario"]


def test_uppercase_numeric_module_heading_replaces_previous_section_and_injects_context_into_continuations():
    repo = _RecordingRepository()
    creator = CreateDocumentEmbeddings(_RecordingProvider(), repo, chunk_size=260, chunk_overlap=20, embedding_model="e5")
    text = (
        "# Finanzas y Dirección Financiera\n\n"
        "## 6. Medidas de Buen Gobierno Corporativo\n\n"
        "Lineamientos de transparencia, consejo de administración y control interno.\n\n"
        "5 FINANCIACIÓN ALTERNATIVA Y GESTIÓN DE TESORERÍA\n"
        "Este módulo presenta las alternativas de financiación fuera de la banca tradicional y las "
        "herramientas modernas de planificación de liquidez corporativa.\n\n"
        "1. Financiación bancaria vs financiación alternativa.\n"
        "2. Pagarés en el MARF, crowdlending y fondos de deuda.\n"
        "3. Gestión de tesorería, previsiones y cash pooling.\n"
        "4. Control de riesgos de liquidez y cobertura."
    )
    chunks = creator.execute("doc-finanzas", text)

    buen_gobierno = [c for c in chunks if "consejo de administración" in c.content]
    assert len(buen_gobierno) == 1
    assert buen_gobierno[0].metadata["section"] == "Finanzas y Dirección Financiera > 6. Medidas de Buen Gobierno Corporativo"

    modulo_chunks = [c for c in chunks if "FINANCIACIÓN ALTERNATIVA" in (c.metadata or {}).get("section", "")]
    assert len(modulo_chunks) >= 2
    # Must NOT stay stuck under "6. Medidas de Buen Gobierno Corporativo"
    assert all("Buen Gobierno" not in c.metadata["section"] for c in modulo_chunks)
    # Continuation chunks with subtopics 1..4 inherit the parent module context and never sever "4." from its text!
    subtopics_chunks = [c for c in modulo_chunks if "1. Financiación bancaria" in c.content or "4. Control de riesgos" in c.content]
    assert len(subtopics_chunks) >= 1
    assert all(
        "[Sección: Finanzas y Dirección Financiera > 5 FINANCIACIÓN ALTERNATIVA Y GESTIÓN DE TESORERÍA]" in c.content
        for c in subtopics_chunks
    )
    assert any("1. Financiación bancaria" in c.content for c in subtopics_chunks)
    assert any("4. Control de riesgos" in c.content for c in subtopics_chunks)


def test_short_uppercase_acronyms_do_not_trigger_false_headings():
    repo = _RecordingRepository()
    creator = CreateDocumentEmbeddings(_RecordingProvider(), repo, chunk_size=500, chunk_overlap=30, embedding_model="e5")
    text = (
        "# Informe Anual\n\n"
        "OCDE\n\n"
        "PYMES\n\n"
        "EBITDA\n\n"
        "**KPI**\n\n"
        "El informe compara indicadores financieros de empresas medianas."
    )
    chunks = creator.execute("doc-acronyms", text)
    assert len(chunks) == 1
    assert chunks[0].metadata["section"] == "Informe Anual"
    assert "OCDE" in chunks[0].content
    assert "PYMES" in chunks[0].content


def test_numbered_subsections_inherit_parent_module_path_when_split_across_chunks():
    repo = _RecordingRepository()
    creator = CreateDocumentEmbeddings(_RecordingProvider(), repo, chunk_size=220, chunk_overlap=20, embedding_model="e5")
    text = (
        "MÓDULO 5: FINANCIACIÓN ALTERNATIVA\n\n"
        "Introducción general al módulo de financiación alternativa y mercados de capitales corporativos.\n\n"
        "5.1 Financiación mediante pagarés\n\n"
        "Requisitos detallados de emisión de pagarés en el Mercado Alternativo de Renta Fija y rating.\n\n"
        "5.2 Gestión de tesorería\n\n"
        "Políticas de caja mínima, previsiones de flujos de efectivo y líneas de crédito revolventes."
    )
    chunks = creator.execute("doc-sub", text)
    sections = [chunk.metadata["section"] for chunk in chunks]
    assert sections == [
        "MÓDULO 5: FINANCIACIÓN ALTERNATIVA",
        "MÓDULO 5: FINANCIACIÓN ALTERNATIVA > 5.1 Financiación mediante pagarés",
        "MÓDULO 5: FINANCIACIÓN ALTERNATIVA > 5.2 Gestión de tesorería",
    ]
    assert "[Sección: MÓDULO 5: FINANCIACIÓN ALTERNATIVA > 5.2 Gestión de tesorería]" in chunks[2].content


def test_all_caps_module_takes_precedence_over_markdown_h2_numbered_subtopics_and_merges_micro_chunks():
    repo = _RecordingRepository()
    creator = CreateDocumentEmbeddings(_RecordingProvider(), repo, chunk_size=1200, chunk_overlap=160, embedding_model="e5")
    text = (
        "5 FINANCIACIÓN ALTERNATIVA Y GESTIÓN DE TESORERÍA\n\n"
        "Este módulo analiza las fuentes de financiación fuera de la banca tradicional y la liquidez corporativa.\n\n"
        "## 1. Financiación Obtenida Directamente de los Inversores\n\n"
        "Emisión directa de bonos corporativos y pagarés en el MARF.\n\n"
        "## 2. Crowdlending y Fondos de Deuda Privada\n\n"
        "Alternativas de crédito directo para empresas en crecimiento.\n\n"
        "## 3. Gestión de Tesorería y Cash Pooling\n\n"
        "Optimización de saldos bancarios y previsiones de caja.\n\n"
        "## 4. Control de Riesgos Financieros\n\n"
        "Coberturas de tipo de interés y riesgo de liquidez.\n\n"
        "6 CONTROL DE GESTIÓN Y PRESUPUESTOS\n\n"
        "Seguimiento de desviaciones presupuestarias y cuadros de mando directivos."
    )
    chunks = creator.execute("doc-fin", text, metadata={"filename": "Finanzas-y-Dirección-Financiera.md"})

    # Micro-fragments of Module 5 merge cleanly into a cohesive module chunk instead of tiny 200-char shards,
    # and Module 6 starts a separate chunk without bleeding into Module 5.
    mod5_chunks = [c for c in chunks if "FINANCIACIÓN ALTERNATIVA" in (c.metadata or {}).get("section", "")]
    mod6_chunks = [c for c in chunks if "CONTROL DE GESTIÓN" in (c.metadata or {}).get("section", "")]
    assert len(mod5_chunks) == 1
    assert len(mod6_chunks) == 1
    assert "1. Financiación Obtenida Directamente de los Inversores" in mod5_chunks[0].content
    assert "4. Control de Riesgos Financieros" in mod5_chunks[0].content
    assert "[Documento: Finanzas y Dirección Financiera | Sección: 5 FINANCIACIÓN ALTERNATIVA Y GESTIÓN DE TESORERÍA]" in mod5_chunks[0].content

    # When chunk_size forces a split between intro and subtopic 1, subtopic 1 MUST still nest under Module 5!
    tight_creator = CreateDocumentEmbeddings(_RecordingProvider(), repo, chunk_size=260, chunk_overlap=20, embedding_model="e5")
    tight_chunks = tight_creator.execute("doc-fin-tight", text, metadata={"filename": "Finanzas-y-Dirección-Financiera.md"})
    sub1 = next(c for c in tight_chunks if "bonos corporativos" in c.content)
    assert sub1.metadata["section"] == (
        "5 FINANCIACIÓN ALTERNATIVA Y GESTIÓN DE TESORERÍA > 1. Financiación Obtenida Directamente de los Inversores"
    )
    assert "[Documento: Finanzas y Dirección Financiera |" in sub1.content


def test_generic_section_inherits_document_label_from_filename():
    repo = _RecordingRepository()
    creator = CreateDocumentEmbeddings(_RecordingProvider(), repo, chunk_size=1200, chunk_overlap=160, embedding_model="e5")
    text = (
        "## Datos Clave\n\n"
        "Modalidad: ONLINE. Comienzo del Máster: Septiembre 2026. Duración: 9 meses. Acceso al PDDI."
    )
    chunks = creator.execute(
        "doc-ia",
        text,
        metadata={"filename": "Máster-en-IA-Financiera-y-Análisis-de-Datos.md"},
    )
    assert len(chunks) == 1
    assert "[Documento: Máster en IA Financiera y Análisis de Datos | Sección: Datos Clave]" in chunks[0].content
    assert "Septiembre 2026" in chunks[0].content

    # Unstructured single-chunk plain text without headings keeps its exact raw content intact.
    plain_chunks = creator.execute("doc-plain", "Synthetic original", metadata={"filename": "fixture.txt"})
    assert len(plain_chunks) == 1
    assert plain_chunks[0].content == "Synthetic original"


def test_ocr_noise_headings_do_not_hijack_explicit_markdown_sections_and_preserve_codes_and_tables():
    repo = _RecordingRepository()
    creator = CreateDocumentEmbeddings(_RecordingProvider(), repo, chunk_size=1200, chunk_overlap=160, embedding_model="e5")
    text = (
        "# 0\n\n"
        "## ONLINE\n\n"
        "## EUDE EUDE EUROPEAN BUSINESS SCHOOL\n\n"
        "## 7POLI POLITÉCNICO GRANCOLOMBIANO\n\n"
        "TOP FSORANKING EUDE5\n\n"
        "Reconocimiento institucional en formación directiva.\n\n"
        "###### **Datos Clave**\n\n"
        "| Campo | Detalle |\n"
        "| --- | --- |\n"
        "| Modalidad | ONLINE |\n"
        "| Comienzo | Septiembre 2026 |\n"
        "| Duración | 12 meses (60 ECTS, RVOE 20252202) |\n\n"
        "###### 2.3. MERCADOS DE RENTA VARIABLE\n\n"
        "Análisis fundamental, valoración por múltiplos y normativa ISO 9001 aplicable.\n\n"
        "###### 3.3. GESTIÓN DE TESORERÍA\n\n"
        "Planificación de liquidez corporativa conforme a ARTÍCULO 5 y ANEXO 1 del manual.\n\n"
        "###### Docente\n\n"
        "Claustro de directivos financieros en activo con experiencia en banca de inversión."
    )
    chunks = creator.execute(
        "doc-mercados",
        text,
        metadata={"filename": "Máster en Finanzas y Mercados Financieros.md"},
    )

    sections = [c.metadata.get("section") for c in chunks if c.metadata]
    # None of the OCR noise / badge stamps may appear as a section or parent path!
    assert all("TOP FSORANKING" not in (s or "") for s in sections)
    assert all("7POLI" not in (s or "") for s in sections)
    assert all("EUDE EUDE" not in (s or "") for s in sections)
    assert all((s or "") != "ONLINE" and not (s or "").startswith("ONLINE >") for s in sections)
    assert all((s or "") != "0" and not (s or "").startswith("0 >") for s in sections)

    # Every explicit Markdown heading is preserved cleanly (without redundant ** bold markers).
    datos_clave = next(c for c in chunks if "Septiembre 2026" in c.content)
    assert datos_clave.metadata["section"] == "Datos Clave"
    assert "[Documento: Máster en Finanzas y Mercados Financieros | Sección: Datos Clave]" in datos_clave.content
    assert "| Modalidad | ONLINE |" in datos_clave.content
    assert "RVOE 20252202" in datos_clave.content

    sec_23 = next(c for c in chunks if "valoración por múltiplos" in c.content)
    assert sec_23.metadata["section"] == "2.3. MERCADOS DE RENTA VARIABLE"
    assert "ISO 9001" in sec_23.content

    sec_33 = next(c for c in chunks if "Planificación de liquidez" in c.content)
    assert sec_33.metadata["section"] == "3.3. GESTIÓN DE TESORERÍA"
    assert "ARTÍCULO 5" in sec_33.content
    assert "ANEXO 1" in sec_33.content

    docente = next(c for c in chunks if "Claustro de directivos" in c.content)
    assert docente.metadata["section"] == "Docente"


def test_residual_html_tags_stripped_from_headings_without_touching_math_symbols():
    repo = _RecordingRepository()
    creator = CreateDocumentEmbeddings(_RecordingProvider(), repo, chunk_size=1200, chunk_overlap=160, embedding_model="e5")
    text = (
        "# 18 EUDE Business School\n\n"
        "## 3/</sup> Metodología y Campus Virtual\n\n"
        "Plataforma digital interactiva disponible 24/7 con sesiones grabadas.\n\n"
        "### <sup>1</sup> <span class=\"hdr\">Requisitos</span> de <sub>Admisión</sub>\n\n"
        "Titulación universitaria oficial y experiencia profesional acreditada.\n\n"
        "## Compras > 500 USD y margen < 10%\n\n"
        "Toda compra > 500 USD con margen < 10% requiere aprobación de dirección financiera."
    )
    chunks = creator.execute("doc-html-headings", text, metadata={"filename": "Guia.md"})

    sections = [c.metadata.get("section", "") for c in chunks if c.metadata]
    assert all("</sup>" not in s and "<sup>" not in s and "<span" not in s and "<sub>" not in s for s in sections)

    campus = next(c for c in chunks if "Plataforma digital" in c.content)
    assert campus.metadata["section"] == "18 EUDE Business School > 3/ Metodología y Campus Virtual"
    assert "</sup>" not in campus.content

    req = next(c for c in chunks if "Titulación universitaria" in c.content)
    assert req.metadata["section"] == "18 EUDE Business School > 3/ Metodología y Campus Virtual > 1 Requisitos de Admisión"

    math_sec = next(c for c in chunks if "aprobación de dirección" in c.content)
    assert math_sec.metadata["section"] == "18 EUDE Business School > Compras > 500 USD y margen < 10%"
    assert "compra > 500 USD" in math_sec.content
    assert "margen < 10%" in math_sec.content



