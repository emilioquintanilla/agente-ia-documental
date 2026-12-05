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


def test_numbered_subsections_inherit_parent_module_path():
    repo = _RecordingRepository()
    creator = CreateDocumentEmbeddings(_RecordingProvider(), repo, chunk_size=400, chunk_overlap=40, embedding_model="e5")
    text = (
        "MÓDULO 5: FINANCIACIÓN ALTERNATIVA\n\n"
        "Introducción general al módulo de financiación.\n\n"
        "5.1 Financiación mediante pagarés\n\n"
        "Requisitos de emisión en mercados alternativos.\n\n"
        "5.2 Gestión de tesorería\n\n"
        "Políticas de caja mínima y líneas de crédito."
    )
    chunks = creator.execute("doc-sub", text)
    sections = [chunk.metadata["section"] for chunk in chunks]
    assert sections == [
        "MÓDULO 5: FINANCIACIÓN ALTERNATIVA",
        "MÓDULO 5: FINANCIACIÓN ALTERNATIVA > 5.1 Financiación mediante pagarés",
        "MÓDULO 5: FINANCIACIÓN ALTERNATIVA > 5.2 Gestión de tesorería",
    ]
    assert "[Sección: MÓDULO 5: FINANCIACIÓN ALTERNATIVA > 5.2 Gestión de tesorería]" in chunks[2].content

