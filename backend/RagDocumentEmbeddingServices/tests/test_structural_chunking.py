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
        "# Documento Operativo Alfa\n\n"
        "## 6. Lineamientos de Supervisión Interna\n\n"
        "Criterios de trazabilidad, comité de revisión y auditoría periódica.\n\n"
        "5 OPERACIONES GENERALES Y CONTROL DE INVENTARIO\n"
        "Este módulo describe los mecanismos de verificación logística y las "
        "herramientas estándar de seguimiento operativo en almacén central.\n\n"
        "1. Recepción verificada frente a orden de suministro.\n"
        "2. Registro de lotes, sellado técnico y custodia.\n"
        "3. Control de stock, rotación programada y alertas.\n"
        "4. Revisión de incidencias operativas y cierre."
    )
    chunks = creator.execute("doc-alfa", text)

    prev_sec = [c for c in chunks if "comité de revisión" in c.content]
    assert len(prev_sec) == 1
    assert prev_sec[0].metadata["section"] == "Documento Operativo Alfa > 6. Lineamientos de Supervisión Interna"

    modulo_chunks = [c for c in chunks if "OPERACIONES GENERALES" in (c.metadata or {}).get("section", "")]
    assert len(modulo_chunks) >= 2
    assert all("Supervisión Interna" not in c.metadata["section"] for c in modulo_chunks)
    subtopics_chunks = [
        c for c in modulo_chunks if "1. Recepción verificada" in c.content or "4. Revisión de incidencias" in c.content
    ]
    assert len(subtopics_chunks) >= 1
    assert all(
        "[Sección: Documento Operativo Alfa > 5 OPERACIONES GENERALES Y CONTROL DE INVENTARIO]" in c.content
        for c in subtopics_chunks
    )
    assert any("1. Recepción verificada" in c.content for c in subtopics_chunks)
    assert any("4. Revisión de incidencias" in c.content for c in subtopics_chunks)


def test_short_uppercase_acronyms_do_not_trigger_false_headings_and_stay_in_body():
    repo = _RecordingRepository()
    creator = CreateDocumentEmbeddings(_RecordingProvider(), repo, chunk_size=500, chunk_overlap=30, embedding_model="e5")
    text = (
        "# Informe Anual\n\n"
        "SIGLA\n\n"
        "NORMA\n\n"
        "METRICA\n\n"
        "**KPI**\n\n"
        "El informe consolida indicadores operativos de unidades regionales."
    )
    chunks = creator.execute("doc-acronyms", text)
    assert len(chunks) == 1
    assert chunks[0].metadata["section"] == "Informe Anual"
    assert "SIGLA" in chunks[0].content
    assert "NORMA" in chunks[0].content
    assert "METRICA" in chunks[0].content


def test_numbered_subsections_inherit_parent_module_path_when_split_across_chunks():
    repo = _RecordingRepository()
    creator = CreateDocumentEmbeddings(_RecordingProvider(), repo, chunk_size=220, chunk_overlap=20, embedding_model="e5")
    text = (
        "MÓDULO 5: OPERACIONES DE PLANTA\n\n"
        "Introducción general al módulo de operaciones de planta y protocolos de mantenimiento preventivo.\n\n"
        "5.1 Verificación mediante sensores\n\n"
        "Requisitos detallados de calibración de sensores de presión en línea principal y registro diario.\n\n"
        "5.2 Control de suministros\n\n"
        "Políticas de reserva mínima, previsiones de consumo mensual y reposición automatizada."
    )
    chunks = creator.execute("doc-sub", text)
    sections = [chunk.metadata["section"] for chunk in chunks]
    assert sections == [
        "MÓDULO 5: OPERACIONES DE PLANTA",
        "MÓDULO 5: OPERACIONES DE PLANTA > 5.1 Verificación mediante sensores",
        "MÓDULO 5: OPERACIONES DE PLANTA > 5.2 Control de suministros",
    ]
    assert "[Sección: MÓDULO 5: OPERACIONES DE PLANTA > 5.2 Control de suministros]" in chunks[2].content


def test_all_caps_module_takes_precedence_over_markdown_h2_numbered_subtopics_and_merges_micro_chunks():
    repo = _RecordingRepository()
    creator = CreateDocumentEmbeddings(_RecordingProvider(), repo, chunk_size=1200, chunk_overlap=160, embedding_model="e5")
    text = (
        "5 OPERACIONES GENERALES Y CONTROL DE INVENTARIO\n\n"
        "Este módulo analiza los circuitos de abastecimiento externo y la disponibilidad en almacén.\n\n"
        "## 1. Recepción Directa de Proveedores Homologados\n\n"
        "Validación documental de albaranes y certificados de calidad.\n\n"
        "## 2. Almacenamiento Temporal y Trazabilidad de Lotes\n\n"
        "Alternativas de ubicación logística para unidades de alta rotación.\n\n"
        "## 3. Control de Inventario y Conciliación Diaria\n\n"
        "Optimización de conteos cíclicos y ajustes de sistema.\n\n"
        "## 4. Prevención de Mermas Operativas\n\n"
        "Protocolos de resguardo ambiental y control de humedad.\n\n"
        "6 AUDITORÍA DE PROCESOS Y SEGUIMIENTO\n\n"
        "Seguimiento de desviaciones operativas y tableros de control técnico."
    )
    chunks = creator.execute("doc-op", text, metadata={"filename": "Documento-Operativo-Alfa.md"})

    mod5_chunks = [c for c in chunks if "OPERACIONES GENERALES" in (c.metadata or {}).get("section", "")]
    mod6_chunks = [c for c in chunks if "AUDITORÍA DE PROCESOS" in (c.metadata or {}).get("section", "")]
    assert len(mod5_chunks) == 1
    assert len(mod6_chunks) == 1
    assert "1. Recepción Directa de Proveedores Homologados" in mod5_chunks[0].content
    assert "4. Prevención de Mermas Operativas" in mod5_chunks[0].content
    assert (
        "[Documento: Documento Operativo Alfa | Sección: 5 OPERACIONES GENERALES Y CONTROL DE INVENTARIO]"
        in mod5_chunks[0].content
    )

    tight_creator = CreateDocumentEmbeddings(_RecordingProvider(), repo, chunk_size=260, chunk_overlap=20, embedding_model="e5")
    tight_chunks = tight_creator.execute("doc-op-tight", text, metadata={"filename": "Documento-Operativo-Alfa.md"})
    sub1 = next(c for c in tight_chunks if "albaranes" in c.content)
    assert sub1.metadata["section"] == (
        "5 OPERACIONES GENERALES Y CONTROL DE INVENTARIO > 1. Recepción Directa de Proveedores Homologados"
    )
    assert "[Documento: Documento Operativo Alfa |" in sub1.content


def test_generic_section_inherits_document_label_from_filename():
    repo = _RecordingRepository()
    creator = CreateDocumentEmbeddings(_RecordingProvider(), repo, chunk_size=1200, chunk_overlap=160, embedding_model="e5")
    text = (
        "## Datos Generales\n\n"
        "Modalidad: Remota. Inicio previsto: Septiembre 2026. Duración: 9 meses. Código interno: REG-01."
    )
    chunks = creator.execute(
        "doc-beta",
        text,
        metadata={"filename": "Manual-Tecnico-Beta.md"},
    )
    assert len(chunks) == 1
    assert "[Documento: Manual Tecnico Beta | Sección: Datos Generales]" in chunks[0].content
    assert "Septiembre 2026" in chunks[0].content

    # Unstructured single-chunk plain text without headings keeps its exact raw content intact.
    plain_chunks = creator.execute("doc-plain", "Synthetic original", metadata={"filename": "fixture.txt"})
    assert len(plain_chunks) == 1
    assert plain_chunks[0].content == "Synthetic original"


def test_ocr_noise_headings_are_blocked_from_section_promotion_without_deleting_body_lines():
    repo = _RecordingRepository()
    creator = CreateDocumentEmbeddings(_RecordingProvider(), repo, chunk_size=1200, chunk_overlap=160, embedding_model="e5")
    text = (
        "# 0\n\n"
        "## SELLO\n\n"
        "## ENTIDAD ENTIDAD ORGANIZACIÓN CENTRAL\n\n"
        "## 9ACRO INSTITUTO SINTÉTICO REGIONAL\n\n"
        "ETIQUETA REGISTRO ABC9\n\n"
        "Identificador técnico en cuerpo: LOTE9 y código SERIE7 verificados en recepción.\n\n"
        "###### **Datos Generales**\n\n"
        "| Campo | Detalle |\n"
        "| --- | --- |\n"
        "| Régimen | Remoto |\n"
        "| Inicio | Septiembre 2026 |\n"
        "| Vigencia | 12 meses (60 unidades, REG-20252202) |\n\n"
        "###### 2.3. ESPECIFICACIONES DE CALIBRACIÓN\n\n"
        "Verificación instrumental, tolerancias por lote y normativa ISO 9001 aplicable.\n\n"
        "###### 3.3. CONTROL DE SUMINISTROS\n\n"
        "Planificación de abastecimiento conforme a ARTÍCULO 5 y ANEXO 1 del manual.\n\n"
        "###### Responsable\n\n"
        "Equipo de especialistas técnicos a cargo de la supervisión operativa."
    )
    chunks = creator.execute(
        "doc-gamma",
        text,
        metadata={"filename": "Especificacion Tecnica Gamma.md"},
    )

    sections = [c.metadata.get("section") for c in chunks if c.metadata]
    # None of the syntactic OCR noise stamps may be promoted to a section or parent path!
    assert all("ETIQUETA REGISTRO ABC9" not in (s or "") for s in sections)
    assert all("9ACRO" not in (s or "") for s in sections)
    assert all("ENTIDAD ENTIDAD" not in (s or "") for s in sections)
    assert all((s or "") != "SELLO" and not (s or "").startswith("SELLO >") for s in sections)
    assert all((s or "") != "0" and not (s or "").startswith("0 >") for s in sections)

    # Non-destructive guarantee: rejected heading lines and body lines with glued digits remain preserved in body text!
    joined_content = "\n".join(c.content for c in chunks)
    assert "ETIQUETA REGISTRO ABC9" in joined_content
    assert "9ACRO INSTITUTO SINTÉTICO REGIONAL" in joined_content
    assert "LOTE9 y código SERIE7" in joined_content

    # Every explicit Markdown heading is preserved cleanly (without redundant ** bold markers).
    datos = next(c for c in chunks if "Septiembre 2026" in c.content)
    assert datos.metadata["section"] == "Datos Generales"
    assert "[Documento: Especificacion Tecnica Gamma | Sección: Datos Generales]" in datos.content
    assert "| Régimen | Remoto |" in datos.content
    assert "REG-20252202" in datos.content

    sec_23 = next(c for c in chunks if "tolerancias por lote" in c.content)
    assert sec_23.metadata["section"] == "2.3. ESPECIFICACIONES DE CALIBRACIÓN"
    assert "ISO 9001" in sec_23.content

    sec_33 = next(c for c in chunks if "Planificación de abastecimiento" in c.content)
    assert sec_33.metadata["section"] == "3.3. CONTROL DE SUMINISTROS"
    assert "ARTÍCULO 5" in sec_33.content
    assert "ANEXO 1" in sec_33.content

    resp = next(c for c in chunks if "Equipo de especialistas" in c.content)
    assert resp.metadata["section"] == "Responsable"


def test_residual_html_tags_stripped_from_headings_without_touching_math_symbols():
    repo = _RecordingRepository()
    creator = CreateDocumentEmbeddings(_RecordingProvider(), repo, chunk_size=1200, chunk_overlap=160, embedding_model="e5")
    text = (
        "# 18 Manual Operativo Central\n\n"
        "## 3/</sup> Metodología y Plataforma Remota\n\n"
        "Sistema digital interactivo disponible 24/7 con registros auditables.\n\n"
        '### <sup>1</sup> <span class="hdr">Requisitos</span> de <sub>Acceso</sub>\n\n'
        "Credencial vigente verificada y habilitación técnica registrada.\n\n"
        "## Lotes > 500 USD y desviación < 10%\n\n"
        "Todo lote > 500 USD con desviación < 10% requiere aprobación de supervisión."
    )
    chunks = creator.execute("doc-html-headings", text, metadata={"filename": "Guia.md"})

    sections = [c.metadata.get("section", "") for c in chunks if c.metadata]
    assert all("</sup>" not in s and "<sup>" not in s and "<span" not in s and "<sub>" not in s for s in sections)

    plat = next(c for c in chunks if "Sistema digital" in c.content)
    assert plat.metadata["section"] == "18 Manual Operativo Central > 3/ Metodología y Plataforma Remota"
    assert "</sup>" not in plat.content

    req = next(c for c in chunks if "Credencial vigente" in c.content)
    assert req.metadata["section"] == "18 Manual Operativo Central > 3/ Metodología y Plataforma Remota > 1 Requisitos de Acceso"

    math_sec = next(c for c in chunks if "aprobación de supervisión" in c.content)
    assert math_sec.metadata["section"] == "18 Manual Operativo Central > Lotes > 500 USD y desviación < 10%"
    assert "lote > 500 USD" in math_sec.content
    assert "desviación < 10%" in math_sec.content
