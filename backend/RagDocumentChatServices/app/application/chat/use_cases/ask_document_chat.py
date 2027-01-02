from collections.abc import Iterator
import re
import unicodedata
from dataclasses import replace

from app.application.chat.ports.chat_history_repository import ChatHistoryRepository
from app.application.chat.ports.llm_provider import LLMProvider
from app.application.embeddings.use_cases.search_similar_chunks import SearchSimilarChunks
from app.domain.chat import AnswerSource, ChatAnswer
from app.shared.constants import MAX_CONTEXT_CHUNKS, MAX_CONTEXT_CHUNK_LENGTH, MAX_HISTORY_MESSAGES
from app.shared.errors import ExternalServiceError

_PAGE_MARKER_RE = re.compile(r"\[page\s+(\d+)\]", re.IGNORECASE)

INSUFFICIENT_EVIDENCE_ANSWER = (
    "No encontré evidencia suficiente en la documentación vigente para responder esta consulta; "
    "este caso no está cubierto en los documentos autorizados disponibles. "
    "Para evitar imprecisiones, te sugiero escalarlo a supervisión o verificar si corresponde "
    "cargar la normativa o manual actualizado."
)


SUMMARY_KEYWORDS = (
    "resumen",
    "resume",
    "resumir",
    "sintesis",
    "sintetiza",
    "analiza",
    "analisis",
    "explica el documento",
    "de que trata",
    "de que se trata",
)

ASSISTANT_ERROR_ANSWER = (
    "No se pudo completar la consulta documental en este momento. "
    "Vuelve a intentarlo en unos segundos o contacta al administrador si el problema persiste."
)

MIN_LEXICAL_FTS_RANK = 0.05
MIN_LEXICAL_COSINE_FLOOR = 0.20

DEFAULT_SEED_LIMIT = 5
MAX_MULTIDOC_SEEDS = 8
MAX_EXPANDED_CONTEXT_CHUNKS = 12
MAX_EXPANDED_CONTEXT_CHARS = 14_400
MAX_COMPARATIVE_CONTEXT_CHUNKS = 14
MAX_COMPARATIVE_CONTEXT_CHARS = 15_000
MAX_COMPARATIVE_DOCS = 6
MAX_PROFILE_PROMPT_DOCS = 8
MAX_MULTITOPIC_SUBQUERIES = 4
MAX_CATALOG_DOCUMENTS = 50
CATALOG_OVERVIEW_DOC_LIMIT = 6
MAX_NEIGHBOR_SEEDS = 3
GLOBAL_DIVERSITY_SCORE_GAP = 0.22
LOW_SUBSTANCE_BODY_MIN_CHARS = 110
LOW_SUBSTANCE_RANK_PENALTY = 0.25

CATALOG_KEYWORDS = (
    "que documentos",
    "que manuales",
    "que archivos",
    "que fuentes",
    "de que documentos",
    "de que manuales",
    "de que archivos",
    "sobre que tienes informacion",
    "de que tienes informacion",
    "tienes informacion",
    "documentos cargados",
    "documentos disponibles",
    "archivos cargados",
    "archivos disponibles",
    "manuales cargados",
    "manuales disponibles",
    "lista de documentos",
    "catalogo de documentos",
    "inventario documental",
    "que tienes cargado",
    "que hay cargado",
    "que hay en la biblioteca",
)

COMPARE_KEYWORDS = (
    "compara",
    "comparar",
    "comparacion",
    "comparativo",
    "comparativa",
    "diferencia",
    "diferencias",
    "contrasta",
    "contrastar",
    "versus",
    " vs ",
    "ambos documentos",
    "entre los documentos",
    "cuadro comparativo",
    "cuadro resumen",
    "en un cuadro",
    "un cuadro",
    "tabla comparativa",
    "matriz",
)

_MULTI_DOC_EVALUATION_RE = re.compile(
    r"(?:\b(?:elegir|escoger|seleccionar|optar|descartar)\b"
    r"|\bcu[aá]l(?:es)?\s+(?:cumple|cumplen|conviene|convienen|recomiendas|se\s+ajusta|se\s+adapta|"
    r"es\s+mejor|son\s+mejores|opci[oó]n|opciones|alternativa|alternativas|documento|archivo|manual)\b"
    r"|\b(?:mejor|mejores|qu[eé])\s+(?:opci[oó]n|opciones|alternativa|alternativas)\b"
    r"|\bcumple(?:n)?\s+(?:con|los|las|estos|estas|dichos|dichas)\b"
    r"|\bbajo\s+(?:[\w]+\s+){0,3}(?:requisitos?|criterios?|condiciones?|restricciones?)\b"
    r"|\b(?:cada|ambos|ambas|todos\s+los|todas\s+las)\s+(?:uno|una|documento|documentos|archivo|archivos|"
    r"manual|manuales|opci[oó]n|opciones|alternativa|alternativas|fuente|fuentes)\b"
    r"|\b(?:resumen|detalle|datos|condiciones|requisitos)\s+de\s+cada\b)",
    re.IGNORECASE,
)

_KV_LINE_RE = re.compile(r"^[ \t\-*•]*[\wÁÉÍÓÚÑÜáéíóúñü /()]{2,40}:[ \t]+\S+", re.MULTILINE)
_TABLE_ROW_RE = re.compile(r"^\|(?![ \t|:\-]+$)[^|\n]+\|[^|\n]*", re.MULTILINE)
_STRUCTURED_LIST_LINE_RE = re.compile(r"^[ \t]*(?:\d+(?:\.\d+)*[.)]|[-*•])[ \t]+\S+", re.MULTILINE)
_QUANTITATIVE_TOKEN_RE = re.compile(
    r"(?:[$€£]\s*\d+(?:[.,]\d+)*|\b\d+(?:[.,:/-]\d+)*\s*%?|\b[A-Z]{2,}-\d+(?:-\d+)*\b)"
)

_SPECIFIC_SECTION_QUERY_RE = re.compile(
    r"\b(?:modulo|capitulo|articulo|seccion|unidad|bloque|anexo|apartado|clausula|temas?\s+del|contenido\s+del)\b",
    re.IGNORECASE,
)
_QUERY_SECTION_NUM_RE = re.compile(
    r"\b(?:modulo|capitulo|articulo|seccion|unidad|bloque|anexo|apartado|clausula)\s+(\d+(?:\.\d+)*)\b",
    re.IGNORECASE,
)
_LEADING_MAJOR_NUM_RE = re.compile(r"^(?:(?:m[oó]dulo|cap[ií]tulo|unidad|bloque|parte|art[ií]culo|anexo)\s+)?(\d+)\b", re.IGNORECASE)
_MULTI_LEVEL_SECTION_NUM_RE = re.compile(r"^(\d+)\.\d+(?:\.\d+)*\.?\s+")
_SECTION_QUERY_STOPWORDS = {
    "de", "del", "la", "las", "el", "los", "y", "en", "con", "por", "para", "un", "una", "unos", "unas",
    "dame", "dime", "indica", "indicame", "explica", "explicame", "detalla", "detallame", "lista", "enumera",
    "cuales", "cual", "son", "que", "tiene", "contiene", "incluye", "temas", "tema", "contenido", "clausula",
    "contenidos", "subtemas", "modulo", "capitulo", "articulo", "seccion", "unidad", "bloque", "anexo", "apartado",
}
_TITLE_STOPWORDS = {
    "de", "del", "la", "las", "el", "los", "y", "en", "con", "por", "para", "un", "una", "unos", "unas",
    "sobre", "entre", "cada", "todos", "todas", "ambos", "ambas", "tabla", "matriz", "cuadro", "resumen",
    "compara", "comparar", "comparativa", "comparativo", "diferencia", "diferencias", "detalla", "detallame",
    "realizar", "hacer", "haz", "hazme", "dame", "cuales", "cual", "son", "documento", "documentos", "archivo",
    "archivos", "manual", "manuales", "opcion", "opciones", "alternativa", "alternativas", "elegir", "cumple", "cumplen",
}
_MAJOR_MODULE_RE = re.compile(
    r"^(?:m[oó]dulo|cap[ií]tulo|unidad|bloque|parte)\b",
    re.IGNORECASE,
)
_NUMBERED_SUBSECTION_RE = re.compile(r"^\d+(?:\.\d+)*[.)]?\s+")
_CONTEXT_HEADER_PREFIX_RE = re.compile(r"^\[(?:Documento|Sección):[^\]]*\]\s*\n?")
_TOC_TITLE_RE = re.compile(
    r"^(?:#{1,6}\s*)?(?:\d{1,2}\s*[/.)]\s*)?(?:[ií]ndice(?:\s+general)?|tabla\s+de\s+contenidos?|contenidos?|sumario)\s*$",
    re.IGNORECASE,
)
_TOC_LINE_RE = re.compile(r"^(?:(?:\d{1,2}\s*/\s*\S.+)|(?:.+\.{3,}\s*\d{1,3}\s*))$")
_SLIDE_DIVIDER_LINE_RE = re.compile(r"^(?:#{1,6}\s*)?\d{1,2}\s*/\s*\S.+$")
_MD_HEADING_LINE_RE = re.compile(r"^#{1,6}\s+.+$")
_TOKEN_RE = re.compile(r"[a-z0-9]{2,}")


def _normalize_ascii(text: str) -> str:
    return unicodedata.normalize("NFKD", (text or "").lower()).encode("ascii", "ignore").decode("ascii")


def _cosine_of(result) -> float:
    meta = result.metadata or {}
    raw_vector_score = meta.get("vector_score")
    if isinstance(raw_vector_score, (int, float)):
        return float(raw_vector_score)
    return float(result.score)


def _strip_context_prefix(content: str) -> str:
    return _CONTEXT_HEADER_PREFIX_RE.sub("", content or "", count=1).strip()


def _token_set(text: str) -> set[str]:
    return set(_TOKEN_RE.findall(_normalize_ascii(text)))


def _query_content_tokens(question: str) -> set[str]:
    return {tok for tok in _token_set(question) if tok not in _TITLE_STOPWORDS and tok not in _SECTION_QUERY_STOPWORDS}


def _is_low_substance_chunk(result) -> bool:
    """Identifies empty slide/cover dividers (<110 useful chars) and general TOC chunks without penalizing lists."""
    body = _strip_context_prefix(result.content or "")
    if not body:
        return True

    lines = [line.strip() for line in body.splitlines() if line.strip()]
    if not lines:
        return True

    meta = result.metadata or {}
    section = str(meta.get("section") or "").strip()
    section_leaf = section.split(" > ")[-1].strip() if section else ""

    # 1. General Table of Contents (TOC): explicit TOC title or >=4 slide-index ("01/ ...") / dotted-page lines.
    # Numbered subtopic lists ("1. ...", "2. ...") or operational step lists do NOT match _TOC_LINE_RE.
    if section_leaf and _TOC_TITLE_RE.match(section_leaf):
        toc_matches = sum(1 for line in lines if _TOC_LINE_RE.match(line))
        if toc_matches >= 2 or len(body) < 220:
            return True
    if _TOC_TITLE_RE.match(lines[0]) and len(lines) >= 2:
        toc_matches = sum(1 for line in lines[1:] if _TOC_LINE_RE.match(line))
        if toc_matches >= 2 or len(body) < 220:
            return True
    if len(lines) >= 4:
        toc_line_count = sum(1 for line in lines if _TOC_LINE_RE.match(line))
        if (toc_line_count / len(lines)) >= 0.70:
            return True

    # 2. Compact structured blocks (>=2 key:value lines or >=2 Markdown table rows) are substantive even when concise.
    if len(_KV_LINE_RE.findall(body)) >= 2 or len(_TABLE_ROW_RE.findall(body)) >= 2:
        return False

    # 3. Empty slide/cover divider (<110 useful chars after excluding heading lines and repeated title/filename).
    raw_filename = str(result.filename or meta.get("filename") or "")
    title_tokens = _token_set(re.sub(r"\.[a-z0-9]{1,5}$", "", raw_filename, flags=re.IGNORECASE)) | _token_set(section_leaf)

    useful_lines: list[str] = []
    for line in lines:
        if _MD_HEADING_LINE_RE.match(line) or _SLIDE_DIVIDER_LINE_RE.match(line):
            continue
        line_tokens = _token_set(line)
        if title_tokens and line_tokens and (len(line_tokens & title_tokens) / len(line_tokens)) >= 0.85:
            continue
        useful_lines.append(line)

    useful_text = " ".join(useful_lines).strip()
    return len(useful_text) < LOW_SUBSTANCE_BODY_MIN_CHARS and len(body) < 220


def _structural_fact_density(result, query_tokens: set[str] | None = None) -> float:
    """Evaluates chunk utility domain-agnostically using structural signals (key:value, tables, lists, numbers) and query overlap."""
    if _is_low_substance_chunk(result):
        return -1.0
    raw_body = _strip_context_prefix(result.content or "")
    kv_hits = min(4, len(_KV_LINE_RE.findall(raw_body)))
    table_hits = min(4, len(_TABLE_ROW_RE.findall(raw_body)))
    list_hits = min(4, len(_STRUCTURED_LIST_LINE_RE.findall(raw_body)))
    quant_hits = min(5, len(_QUANTITATIVE_TOKEN_RE.findall(raw_body)))

    q_overlap = 0.0
    if query_tokens:
        chunk_tokens = _token_set(f"{(result.metadata or {}).get('section') or ''} {raw_body}")
        q_overlap = len(chunk_tokens & query_tokens) / max(1, len(query_tokens))

    length_bonus = 0.20 if len(raw_body) >= 180 else 0.0
    return (
        kv_hits * 0.75
        + table_hits * 0.65
        + list_hits * 0.30
        + quant_hits * 0.45
        + q_overlap * 1.5
        + length_bonus
    )


def _rank_priority(result) -> float:
    """Sorting score that penalizes empty dividers/TOCs and uses structural density as a light tie-breaker."""
    base = _cosine_of(result)
    if _is_low_substance_chunk(result):
        return base - LOW_SUBSTANCE_RANK_PENALTY
    tie_breaker = min(0.04, max(0.0, _structural_fact_density(result)) * 0.01)
    return base + tie_breaker


def _title_overlap_score(question: str, filename: str) -> float:
    q_tokens = {tok for tok in _token_set(question) if tok not in _TITLE_STOPWORDS}
    f_tokens = {tok for tok in _token_set(re.sub(r"\.[a-z0-9]{1,5}$", "", filename, flags=re.IGNORECASE)) if tok not in _TITLE_STOPWORDS}
    if not q_tokens or not f_tokens:
        return 0.0
    return len(q_tokens & f_tokens) / max(1, min(len(q_tokens), len(f_tokens)))


def _profile_text(profile: dict | None) -> str:
    if not isinstance(profile, dict) or not profile:
        return ""
    parts: list[str] = []
    for key in ("official_title", "document_type", "executive_summary"):
        val = profile.get(key)
        if isinstance(val, str) and val.strip():
            parts.append(val)
    attrs = profile.get("key_attributes")
    if isinstance(attrs, dict):
        for k, v in attrs.items():
            parts.append(f"{k} {v}")
    sections = profile.get("main_sections")
    if isinstance(sections, list):
        parts.extend(str(s) for s in sections if s)
    return " ".join(parts)


def _profile_overlap_score(question: str, profile: dict | None) -> float:
    q_tokens = _query_content_tokens(question)
    p_tokens = _token_set(_profile_text(profile))
    if not q_tokens or not p_tokens:
        return 0.0
    return len(q_tokens & p_tokens) / max(1, len(q_tokens))


def _section_parts(section: str | None) -> list[str]:
    if not isinstance(section, str) or not section.strip():
        return []
    return [part.strip() for part in section.split(" > ") if part.strip()]


def _looks_like_major_all_caps(segment: str) -> bool:
    letters = [ch for ch in segment if ch.isalpha()]
    return len(letters) >= 10 and (sum(1 for ch in letters if ch.isupper()) / len(letters)) >= 0.85


def _extract_leading_major_number(segment: str) -> str | None:
    multi = _MULTI_LEVEL_SECTION_NUM_RE.match(segment.strip())
    if multi:
        return multi.group(1)
    match = _LEADING_MAJOR_NUM_RE.match(segment.strip())
    return match.group(1) if match else None


def _is_specific_section_query(question: str) -> bool:
    return bool(_SPECIFIC_SECTION_QUERY_RE.search(_normalize_ascii(question)))


_TOPIC_CLAUSE_INTRO_RE = re.compile(
    r"\b(?:sobre|acerca\s+de|respecto\s+(?:a|de)|en\s+relaci[oó]n\s+con)\s+(.+)$",
    re.IGNORECASE,
)
_LEADING_REQUEST_VERB_RE = re.compile(
    r"^(?:[¿?¡!\s]*(?:qu[eé]\s+(?:indica|dice|establece|incluye|se[nñ]ala|contiene)|"
    r"cu[aá]les\s+son|dame|dime|explica(?:me)?|detalla(?:me)?|indica(?:me)?|resume(?:me)?)\s+)+",
    re.IGNORECASE,
)
_LEADING_SUBTOPIC_DET_RE = re.compile(
    r"^(?:sus|su|el|la|los|las|un|una|unos|unas|del|de\s+la|de\s+los|de\s+las|de|al|sobre)\s+",
    re.IGNORECASE,
)
_TRAILING_PREPOSITION_RE = re.compile(r"\s+(?:del|de\s+la|de\s+los|de\s+las|de|en|para|sobre)$", re.IGNORECASE)
_MULTI_COMMA_SPLIT_RE = re.compile(r"\s*[,;]\s*(?:y\s+|e\s+)?|\s+(?:y|e)\s+", re.IGNORECASE)
_TWO_PART_CONJ_RE = re.compile(r"\s+(?:y|e)\s+", re.IGNORECASE)


def _strip_document_title_from_text(text: str, filename: str | None) -> str:
    """Removes the matched document title/stem from text (accent-insensitive) before splitting subtopics."""
    if not text or not filename:
        return text
    stem = re.sub(r"\.[a-z0-9]{1,5}$", "", filename.strip(), flags=re.IGNORECASE)
    stem_words = [w for w in re.split(r"[\s\-_]+", _normalize_ascii(stem)) if w]
    if len(stem_words) < 2:
        return text

    # Build a word-token sequence with original character spans so accent-insensitive removal preserves clean text.
    word_spans = [(m.start(), m.end(), _normalize_ascii(m.group(0))) for m in re.finditer(r"[^\s¿?¡!,;:.()\"']+", text)]
    if not word_spans:
        return text

    words_norm = [w for _, _, w in word_spans]
    n = len(stem_words)
    for start_idx in range(len(words_norm) - n + 1):
        if words_norm[start_idx : start_idx + n] == stem_words:
            cut_start = word_spans[start_idx][0]
            cut_end = word_spans[start_idx + n - 1][1]
            return f"{text[:cut_start]} {text[cut_end:]}".strip()

    # Partial contiguous title match (e.g. "Operaciones y Control General" when user omits a leading prefix).
    min_match = min(len(stem_words), 3)
    for window in range(len(stem_words) - 1, min_match - 1, -1):
        for offset in range(len(stem_words) - window + 1):
            sub = stem_words[offset : offset + window]
            for start_idx in range(len(words_norm) - window + 1):
                if words_norm[start_idx : start_idx + window] == sub:
                    cut_start = word_spans[start_idx][0]
                    cut_end = word_spans[start_idx + window - 1][1]
                    return f"{text[:cut_start]} {text[cut_end:]}".strip()
    return text


def _clean_subtopic_phrase(raw: str) -> str:
    cleaned = raw.strip(" ¿?¡!.,;:()\"'\t\n")
    prev = None
    while cleaned and cleaned != prev:
        prev = cleaned
        cleaned = _LEADING_SUBTOPIC_DET_RE.sub("", cleaned).strip(" ¿?¡!.,;:()\"'\t\n")
    cleaned = _TRAILING_PREPOSITION_RE.sub("", cleaned).strip(" ¿?¡!.,;:()\"'\t\n")
    return re.sub(r"\s+", " ", cleaned)


def _extract_multitopic_subqueries(question: str, target_filename: str | None = None) -> list[str]:
    """Deterministically extracts 2..4 independent subtopics from a compound query.

    Never splits single-module/section queries (e.g. 'sección OPERACIONES GENERALES Y CONTROL INTERNO')
    and strips the detected document title before inspecting conjunctions.
    """
    if not question or _is_specific_section_query(question):
        return []

    stripped = _strip_document_title_from_text(question.strip(), target_filename)
    stripped = stripped.strip(" ¿?¡!.\t\n")
    if not stripped:
        return []

    intro_match = _TOPIC_CLAUSE_INTRO_RE.search(stripped)
    has_explicit_intro = intro_match is not None
    clause = intro_match.group(1).strip() if intro_match else _LEADING_REQUEST_VERB_RE.sub("", stripped).strip()
    if not has_explicit_intro and ":" in clause:
        after_colon = clause.split(":", 1)[1].strip()
        after_colon = re.sub(r"\.\s*¿[^?]*\??$", "", after_colon).strip(" ¿?¡!.\t\n")
        if "," in after_colon or ";" in after_colon:
            clause = after_colon
    clause = _TRAILING_PREPOSITION_RE.sub("", clause).strip(" ¿?¡!.\t\n")
    if not clause:
        return []

    has_list_punct = "," in clause or ";" in clause
    if has_list_punct:
        raw_parts = _MULTI_COMMA_SPLIT_RE.split(clause)
    elif has_explicit_intro and _TWO_PART_CONJ_RE.search(clause):
        raw_parts = _TWO_PART_CONJ_RE.split(clause)
        # For a 2-part 'sobre X y Y' split without commas, require both sides to be substantive phrases (>=6 chars).
        if len(raw_parts) != 2 or any(len(_clean_subtopic_phrase(part)) < 6 for part in raw_parts):
            return []
    else:
        return []

    subtopics: list[str] = []
    seen_norm: set[str] = set()
    for part in raw_parts:
        cleaned = _clean_subtopic_phrase(part)
        norm = _normalize_ascii(cleaned)
        if len(cleaned) < 4 or not _token_set(norm) or norm in seen_norm:
            continue
        seen_norm.add(norm)
        subtopics.append(cleaned)
        if len(subtopics) >= MAX_MULTITOPIC_SUBQUERIES:
            break

    return subtopics if len(subtopics) >= 2 else []


def _matches_specific_section_seed(question: str, top_seed) -> bool:
    """True only when the user asks about a specific module/chapter/article/section AND Seed #1 strongly matches it."""
    if not question or not _is_specific_section_query(question):
        return False
    if _cosine_of(top_seed) < 0.70:
        return False
    seed_section = str((top_seed.metadata or {}).get("section") or "").strip()
    if not seed_section:
        return False

    q_norm = _normalize_ascii(question)
    sec_norm = _normalize_ascii(seed_section)
    q_topics = {tok for tok in _token_set(q_norm) if tok not in _SECTION_QUERY_STOPWORDS and not tok.isdigit()}
    sec_tokens = {tok for tok in _token_set(sec_norm) if tok not in _SECTION_QUERY_STOPWORDS}

    # Case 1: Question names a specific number (e.g. "módulo 5", "artículo 12") matching a section segment.
    num_match = _QUERY_SECTION_NUM_RE.search(q_norm)
    if num_match:
        target_num = num_match.group(1)
        for part in _section_parts(seed_section):
            if _extract_leading_major_number(part) == target_num.split(".")[0]:
                if not q_topics or len(q_topics & sec_tokens) >= 1:
                    return True

    # Case 2: Question names a specific module/section title with high lexical overlap against Seed #1's section.
    if len(q_topics) >= 2:
        overlap = len(q_topics & sec_tokens)
        if overlap >= 2 and (overlap / len(q_topics)) >= 0.50:
            return True
    return False


def _shares_module_family(seed_section: str | None, candidate_section: str | None) -> bool:
    """True when candidate_section belongs to the same section/module family as seed_section."""
    seed_parts = _section_parts(seed_section)
    cand_parts = _section_parts(candidate_section)
    if not seed_parts or not cand_parts:
        return False
    seed_norm = [p.lower() for p in seed_parts]
    cand_norm = [p.lower() for p in cand_parts]
    if cand_norm == seed_norm:
        return True
    if len(cand_norm) > len(seed_norm) and cand_norm[: len(seed_norm)] == seed_norm:
        return True
    if len(seed_norm) > len(cand_norm) and seed_norm[: len(cand_norm)] == cand_norm:
        return True
    if len(seed_norm) >= 2 and len(cand_norm) >= 2 and cand_norm[:2] == seed_norm[:2]:
        return True
    return False


def _is_compatible_neighbor_section(
    seed_section: str | None,
    neighbor_section: str | None,
    *,
    forward: bool,
    step_distance: int,
) -> bool:
    """Allows contiguous chunks in the same section, child subsections, or sibling subsections of the same parent."""
    seed_parts = _section_parts(seed_section)
    neighbor_parts = _section_parts(neighbor_section)

    # Unstructured / pre-reindex chunks without section metadata: allow immediate continuity (+1/+2 forward).
    if not seed_parts or not neighbor_parts:
        return forward and step_distance <= 2

    seed_norm = [part.lower() for part in seed_parts]
    neighbor_norm = [part.lower() for part in neighbor_parts]

    # 1. Exact same section path.
    if neighbor_norm == seed_norm:
        return True

    # Guard against crossing into a differently numbered multi-level section (e.g. "3.3. ..." while in Module 5).
    seed_leaf = seed_parts[-1]
    neighbor_leaf = neighbor_parts[-1]
    seed_major_num = _extract_leading_major_number(seed_leaf)
    neighbor_multi_num = _MULTI_LEVEL_SECTION_NUM_RE.match(neighbor_leaf)
    if seed_major_num and neighbor_multi_num and neighbor_multi_num.group(1) != seed_major_num:
        return False

    # 2. Backward step: allow parent section right before a subsection hit (e.g. module intro before subtopic 1).
    if not forward:
        return len(neighbor_norm) < len(seed_norm) and seed_norm[: len(neighbor_norm)] == neighbor_norm

    # 3. Forward step: child subsection under the seed section (e.g. Module 5 -> Module 5 > 1. Subtopic).
    if len(neighbor_norm) > len(seed_norm) and neighbor_norm[: len(seed_norm)] == seed_norm:
        return True

    # 4. Forward step: sibling subsection sharing the same module/chapter parent (depth >= 3 shares H1 + H2).
    if len(seed_norm) >= 3 and len(neighbor_norm) >= 3 and neighbor_norm[:2] == seed_norm[:2]:
        return True

    # 5. Forward step at depth == 2 (no H1 title): sibling numbered subsections under the same parent module.
    if len(seed_norm) == 2 and len(neighbor_norm) == 2 and neighbor_norm[0] == seed_norm[0]:
        seed_sub = seed_parts[1]
        neighbor_sub = neighbor_parts[1]
        if (
            _NUMBERED_SUBSECTION_RE.match(seed_sub)
            and _NUMBERED_SUBSECTION_RE.match(neighbor_sub)
            and not _MAJOR_MODULE_RE.match(neighbor_sub)
            and not _looks_like_major_all_caps(neighbor_sub)
        ):
            return True

    # 6. Defensive fallback for irregular/pre-reindex docs: a major module header followed immediately by
    # flat numbered subtopics ("1. ...", "2. ...", "3. ...", "4. ...").
    if (
        len(neighbor_parts) == 1
        and (_looks_like_major_all_caps(seed_leaf) or _MAJOR_MODULE_RE.match(seed_leaf))
        and _NUMBERED_SUBSECTION_RE.match(neighbor_leaf)
        and not _MULTI_LEVEL_SECTION_NUM_RE.match(neighbor_leaf)
        and not _MAJOR_MODULE_RE.match(neighbor_leaf)
        and not _looks_like_major_all_caps(neighbor_leaf)
    ):
        return True

    return False


class AskDocumentChat:
    def __init__(
        self,
        search_similar_chunks: SearchSimilarChunks,
        llm_provider: LLMProvider,
        chat_history_repository: ChatHistoryRepository | None = None,
        min_similarity_score: float = 0.0,
    ) -> None:
        self._search_similar_chunks = search_similar_chunks
        self._llm_provider = llm_provider
        self._chat_history_repository = chat_history_repository
        self._min_similarity_score = max(0.0, min(1.0, float(min_similarity_score)))

    def _is_result_relevant(self, result) -> bool:
        """Evaluates chunk relevance against direct cosine similarity (never RRF score)."""
        if self._min_similarity_score <= 0.0:
            return True
        meta = result.metadata or {}
        cosine_score = _cosine_of(result)
        if cosine_score >= self._min_similarity_score:
            return True

        channel = meta.get("retrieval_channel")
        raw_fts_rank = meta.get("fts_rank")
        if (
            channel in ("fts", "hybrid")
            and isinstance(raw_fts_rank, (int, float))
            and float(raw_fts_rank) >= MIN_LEXICAL_FTS_RANK
            and cosine_score >= max(MIN_LEXICAL_COSINE_FLOOR, self._min_similarity_score * 0.6)
        ):
            return True
        return False

    def _filter_relevant_results(self, results: list, mode: str) -> list:
        if mode == "summary" or self._min_similarity_score <= 0.0:
            return results
        return [result for result in results if self._is_result_relevant(result)]

    def _balance_results_by_document(
        self,
        relevant_results: list,
        *,
        document_ids: list[str] | None,
        question: str,
    ) -> list:
        """Balances ONLY already-relevant chunks across documents (never forcing chunks below MIN_SIMILARITY_SCORE)."""
        if not relevant_results:
            return []

        # Prioritize substantive chunks over empty slide dividers / general TOCs without dropping fallback results.
        prioritized = sorted(relevant_results, key=_rank_priority, reverse=True)

        unique_selected = list(dict.fromkeys(doc_id for doc_id in (document_ids or []) if doc_id))
        grouped: dict[str, list] = {}
        for item in prioritized:
            grouped.setdefault(item.document_id, []).append(item)

        # Preserve substantive priority inside each document group, and rank documents by best substantive score.
        ordered_doc_ids = sorted(
            grouped.keys(),
            key=lambda doc_id: max(_rank_priority(hit) for hit in grouped[doc_id]),
            reverse=True,
        )

        raw_limit = getattr(self._search_similar_chunks, "_limit", None)
        seed_limit = (
            min(raw_limit, MAX_CONTEXT_CHUNKS)
            if isinstance(raw_limit, int) and raw_limit > 0
            else MAX_CONTEXT_CHUNKS
        )

        if len(ordered_doc_ids) <= 1:
            return prioritized[:seed_limit]

        is_multi_eval = self._is_multi_doc_evaluation_request(question)

        if len(unique_selected) >= 2:
            # Explicit multi-document selection: round-robin across documents that actually had relevant hits.
            base = min(seed_limit, DEFAULT_SEED_LIMIT)
            target = min(max(base, len(ordered_doc_ids) * 2), MAX_MULTIDOC_SEEDS)
            balanced: list = []
            cursor = {doc_id: 0 for doc_id in ordered_doc_ids}
            while len(balanced) < target:
                progressed = False
                for doc_id in ordered_doc_ids:
                    idx = cursor[doc_id]
                    if idx < len(grouped[doc_id]):
                        balanced.append(grouped[doc_id][idx])
                        cursor[doc_id] = idx + 1
                        progressed = True
                        if len(balanced) >= target:
                            break
                if not progressed:
                    break
            return balanced

        # Global scope ("Todos los documentos"): if the question explicitly names a single document, respect its lead;
        # otherwise apply default multi-document diversity across all competitive relevant documents.
        if not is_multi_eval and self._resolve_single_target_document(question, document_ids, relevant_results) is not None:
            return prioritized[:seed_limit]

        best_global_score = max(_cosine_of(hit) for hit in grouped[ordered_doc_ids[0]])
        competitive_docs = [
            doc_id
            for doc_id in ordered_doc_ids
            if is_multi_eval or max(_cosine_of(hit) for hit in grouped[doc_id]) >= best_global_score - GLOBAL_DIVERSITY_SCORE_GAP
        ]
        if len(competitive_docs) <= 1:
            return prioritized[:seed_limit]

        base = min(seed_limit, DEFAULT_SEED_LIMIT)
        if seed_limit < DEFAULT_SEED_LIMIT:
            target = seed_limit
        else:
            target = min(MAX_CONTEXT_CHUNKS, max(base, min(len(competitive_docs) * 2, MAX_MULTIDOC_SEEDS)))
        max_per_doc = max(2, (target + len(competitive_docs) - 1) // len(competitive_docs))
        balanced = []
        counts = {doc_id: 0 for doc_id in ordered_doc_ids}
        cursor = {doc_id: 0 for doc_id in ordered_doc_ids}

        while len(balanced) < target:
            progressed = False
            for doc_id in competitive_docs:
                idx = cursor[doc_id]
                if idx < len(grouped[doc_id]) and counts[doc_id] < max_per_doc:
                    balanced.append(grouped[doc_id][idx])
                    cursor[doc_id] = idx + 1
                    counts[doc_id] += 1
                    progressed = True
                    if len(balanced) >= target:
                        break
            if not progressed:
                break

        # Fill any leftover slots from remaining relevant hits without violating relevance gate.
        seen_ids = {item.chunk_id for item in balanced}
        for item in prioritized:
            if len(balanced) >= target:
                break
            if item.chunk_id not in seen_ids:
                seen_ids.add(item.chunk_id)
                balanced.append(item)
        return balanced

    def _fetch_authorized_profiles(
        self,
        document_ids: list[str] | None = None,
        limit: int = MAX_CATALOG_DOCUMENTS,
    ) -> dict[str, object]:
        fetcher = getattr(self._search_similar_chunks, "get_document_profiles", None)
        if not callable(fetcher):
            return {}
        unique_selected = list(dict.fromkeys(doc_id for doc_id in (document_ids or []) if doc_id))
        records = fetcher(document_ids=unique_selected or None, limit=limit) or []
        by_doc: dict[str, object] = {}
        allowed = set(unique_selected) if unique_selected else None
        for rec in records:
            doc_id = getattr(rec, "document_id", None)
            profile = getattr(rec, "profile", None)
            if not doc_id or not isinstance(profile, dict) or not profile:
                continue
            if allowed is not None and doc_id not in allowed:
                continue
            by_doc[str(doc_id)] = rec
        return by_doc

    def _select_comparative_target_docs(
        self,
        question: str,
        document_ids: list[str] | None,
        relevant_initial: list,
        profiles_by_doc: dict[str, object] | None = None,
    ) -> list[str]:
        """Selects 2..6 relevant target documents for comparative/evaluation queries (scalable for >6 docs)."""
        unique_selected = list(dict.fromkeys(doc_id for doc_id in (document_ids or []) if doc_id))
        profiles = profiles_by_doc or {}

        best_score_by_doc: dict[str, float] = {}
        filename_by_doc: dict[str, str] = {}
        for item in relevant_initial:
            score = _rank_priority(item)
            if item.document_id not in best_score_by_doc or score > best_score_by_doc[item.document_id]:
                best_score_by_doc[item.document_id] = score
            if item.filename and item.document_id not in filename_by_doc:
                filename_by_doc[item.document_id] = item.filename

        if len(unique_selected) >= 2:
            # Explicit chips: strictly stay within selected docs; allow docs with relevant hits or saved profiles.
            relevant_selected = [
                doc_id for doc_id in unique_selected if doc_id in best_score_by_doc or doc_id in profiles
            ]
            relevant_selected.sort(
                key=lambda doc_id: (
                    best_score_by_doc.get(doc_id, 0.0)
                    + (0.45 * _profile_overlap_score(question, getattr(profiles.get(doc_id), "profile", None)))
                ),
                reverse=True,
            )
            return relevant_selected[:MAX_COMPARATIVE_DOCS]

        lister = getattr(self._search_similar_chunks, "list_authorized_documents", None)
        authorized = lister(limit=MAX_CATALOG_DOCUMENTS) if callable(lister) else []
        if not authorized:
            candidate_ids = list(dict.fromkeys([*best_score_by_doc.keys(), *profiles.keys()]))
            candidate_ids.sort(
                key=lambda doc_id: (
                    best_score_by_doc.get(doc_id, 0.0)
                    + 0.45 * _profile_overlap_score(question, getattr(profiles.get(doc_id), "profile", None))
                ),
                reverse=True,
            )
            return candidate_ids[:MAX_COMPARATIVE_DOCS]

        # Library with 2..MAX_COMPARATIVE_DOCS documents: include all authorized docs as candidates.
        if len(authorized) <= MAX_COMPARATIVE_DOCS:
            return [doc_id for doc_id, _ in authorized]

        # Library with >MAX_COMPARATIVE_DOCS documents: rank by semantic score + title overlap + profile overlap.
        scored_docs: list[tuple[float, str]] = []
        for doc_id, fname in authorized:
            sem_score = best_score_by_doc.get(doc_id, 0.0)
            title_score = _title_overlap_score(question, fname or filename_by_doc.get(doc_id, ""))
            profile_score = _profile_overlap_score(question, getattr(profiles.get(doc_id), "profile", None))
            combined = sem_score + 0.35 * title_score + 0.45 * profile_score
            if combined > 0.0:
                scored_docs.append((combined, doc_id))

        scored_docs.sort(key=lambda pair: pair[0], reverse=True)
        return [doc_id for _, doc_id in scored_docs[:MAX_COMPARATIVE_DOCS]]

    def _prepare_comparative_context(
        self,
        question: str,
        document_ids: list[str] | None,
        relevant_initial: list,
    ) -> tuple[list, list] | None:
        """Builds balanced chunks/doc + bounded saved document profiles within conservative Groq budget."""
        unique_selected = list(dict.fromkeys(doc_id for doc_id in (document_ids or []) if doc_id))
        profiles_by_doc = self._fetch_authorized_profiles(document_ids=unique_selected or None, limit=MAX_CATALOG_DOCUMENTS)
        target_doc_ids = self._select_comparative_target_docs(
            question,
            document_ids,
            relevant_initial,
            profiles_by_doc=profiles_by_doc,
        )
        if len(target_doc_ids) < 2:
            return None

        query_tokens = _query_content_tokens(question)

        # Single-SQL per-document semantic+FTS lookup (via ROW_NUMBER() OVER (PARTITION BY document_id)).
        try:
            per_doc_search = self._search_similar_chunks.execute(
                question,
                document_ids=target_doc_ids,
                per_doc_limit=6,
            )
        except TypeError:
            per_doc_search = self._search_similar_chunks.execute(question, document_ids=target_doc_ids)
        per_doc_relevant = self._filter_relevant_results(per_doc_search, mode="qa")

        # Multi-criterion decision queries (e.g. 2-4 strict requirements): single batched embedding pass across target docs.
        subtopic_relevant: list = []
        subtopics = _extract_multitopic_subqueries(question)
        if len(subtopics) >= 2:
            batch_executor = getattr(self._search_similar_chunks, "execute_batch", None)
            if callable(batch_executor):
                for sub_hits in batch_executor(subtopics, document_ids=target_doc_ids, per_query_limit=3):
                    subtopic_relevant.extend(self._filter_relevant_results(sub_hits, mode="qa"))

        grouped: dict[str, list] = {}
        for item in [*per_doc_relevant, *subtopic_relevant, *relevant_initial]:
            if item.document_id in target_doc_ids:
                grouped.setdefault(item.document_id, []).append(item)

        doc_context_fetcher = getattr(self._search_similar_chunks, "get_document_context", None)
        structured_fetcher = getattr(self._search_similar_chunks, "get_structured_chunks", None)

        # Identify docs eligible for profile-backed rescue (e.g. key specs buried/displaced by long lists):
        # strictly requires a saved profile matching the query (or explicit pinned chip) and verifiable chunks.
        selected_set = set(unique_selected)
        rescue_candidates = [
            doc_id
            for doc_id in target_doc_ids
            if not grouped.get(doc_id)
            and doc_id in profiles_by_doc
            and (
                doc_id in selected_set
                or _profile_overlap_score(question, getattr(profiles_by_doc[doc_id], "profile", None)) > 0.0
            )
        ]

        fetch_doc_ids = list(dict.fromkeys([doc_id for doc_id in target_doc_ids if grouped.get(doc_id)] + rescue_candidates))
        if len(fetch_doc_ids) < 2:
            return None

        # Zero N+1: batch-fetch initial document scans and structured chunks across all candidate docs in single calls.
        ctx_by_doc: dict[str, list] = {}
        if callable(doc_context_fetcher):
            for item in doc_context_fetcher(document_ids=fetch_doc_ids, limit_per_document=36):
                ctx_by_doc.setdefault(item.document_id, []).append(item)

        struct_by_doc: dict[str, list] = {}
        if callable(structured_fetcher):
            try:
                struct_items = structured_fetcher(document_ids=fetch_doc_ids, limit_per_document=6, query_text=question)
            except TypeError:
                struct_items = structured_fetcher(document_ids=fetch_doc_ids, limit_per_document=6)
            for item in struct_items:
                struct_by_doc.setdefault(item.document_id, []).append(item)

        for doc_id in rescue_candidates:
            pool = [
                item
                for item in [*struct_by_doc.get(doc_id, []), *ctx_by_doc.get(doc_id, [])]
                if not _is_low_substance_chunk(item)
            ]
            if not pool:
                pool = [*struct_by_doc.get(doc_id, []), *ctx_by_doc.get(doc_id, [])]
            if pool:
                pool.sort(key=lambda item: (_structural_fact_density(item, query_tokens), -item.chunk_index), reverse=True)
                grouped[doc_id] = [
                    replace(
                        pool[0],
                        score=round(max(self._min_similarity_score, 0.45), 4),
                        metadata={**(pool[0].metadata or {}), "retrieval_channel": "profile_rescue"},
                    )
                ]

        # Respect anti-hallucination: keep documents backed by relevant hits or profile-rescued verifiable chunks.
        active_docs = [doc_id for doc_id in target_doc_ids if grouped.get(doc_id)]
        if len(active_docs) < 2:
            return None

        per_doc_quota = max(2, min(5, MAX_COMPARATIVE_CONTEXT_CHUNKS // len(active_docs)))

        per_doc_candidates: dict[str, list] = {}
        for doc_id in active_docs:
            deduped: list = []
            seen_pos: set[int] = set()
            for hit in sorted(grouped[doc_id], key=_rank_priority, reverse=True):
                if hit.chunk_index not in seen_pos:
                    seen_pos.add(hit.chunk_index)
                    deduped.append(hit)

            base_score = max(_cosine_of(hit) for hit in deduped)
            extra_pool: list = []
            extra_seen: set[int] = set(seen_pos)

            # 1. Initial 36-chunk scan per document (batched outside loop).
            for item in ctx_by_doc.get(doc_id, []):
                if item.chunk_index not in extra_seen and not _is_low_substance_chunk(item):
                    extra_seen.add(item.chunk_index)
                    extra_pool.append(item)

            # 2. Scalable structural SQL/FTS fallback for long documents (>36 chunks, batched outside loop).
            for item in struct_by_doc.get(doc_id, []):
                if item.chunk_index not in extra_seen and not _is_low_substance_chunk(item):
                    extra_seen.add(item.chunk_index)
                    extra_pool.append(item)

            extra_pool.sort(
                key=lambda item: (_structural_fact_density(item, query_tokens), -item.chunk_index),
                reverse=True,
            )
            substantive_count = sum(1 for item in deduped if not _is_low_substance_chunk(item))
            dense_count = sum(1 for item in deduped if _structural_fact_density(item, query_tokens) >= 1.5)
            needed_overview = max(2 if dense_count == 0 else 1, per_doc_quota - substantive_count)
            for extra in extra_pool[: max(needed_overview, 2)]:
                if _structural_fact_density(extra, query_tokens) < 1.0 and substantive_count >= per_doc_quota:
                    continue
                seen_pos.add(extra.chunk_index)
                deduped.append(
                    replace(
                        extra,
                        score=round(max(self._min_similarity_score, base_score - 0.02), 4),
                        metadata={**(extra.metadata or {}), "retrieval_channel": "overview"},
                    )
                )

            # Reserve 1-2 slots per document for structurally dense factual chunks (key:value, tables, quantitative specs)
            # so generic narrative paragraphs never crowd out hard specifications.
            non_low = [item for item in deduped if not _is_low_substance_chunk(item)]
            low_fallback = [item for item in deduped if _is_low_substance_chunk(item)]

            dense_ranked = sorted(
                [item for item in non_low if _structural_fact_density(item, query_tokens) >= 1.5],
                key=lambda item: (_structural_fact_density(item, query_tokens), _cosine_of(item), -item.chunk_index),
                reverse=True,
            )
            reserved_slots = min(2, max(1, per_doc_quota - 1))
            selected: list = []
            selected_positions: set[int] = set()
            for item in dense_ranked[:reserved_slots]:
                selected.append(item)
                selected_positions.add(item.chunk_index)

            for pool in (sorted(non_low, key=_rank_priority, reverse=True), low_fallback):
                for item in pool:
                    if len(selected) >= per_doc_quota:
                        break
                    if item.chunk_index not in selected_positions:
                        selected_positions.add(item.chunk_index)
                        selected.append(item)
                if len(selected) >= per_doc_quota:
                    break

            per_doc_candidates[doc_id] = selected[:per_doc_quota]

        # Rank active documents by their strongest substantive hit.
        ordered_docs = sorted(
            active_docs,
            key=lambda doc_id: max(_rank_priority(item) for item in per_doc_candidates[doc_id]),
            reverse=True,
        )

        # Interleave round-robin within conservative Groq budget (<=14 chunks / <=15,000 chars) without duplicates.
        max_chunks = min(MAX_COMPARATIVE_CONTEXT_CHUNKS, MAX_CONTEXT_CHUNKS)
        final_items: list = []
        seen_chunk_ids: set[str] = set()
        seen_positions: set[tuple[str, int]] = set()
        total_chars = 0
        cursor = {doc_id: 0 for doc_id in ordered_docs}

        while len(final_items) < max_chunks:
            progressed = False
            for doc_id in ordered_docs:
                candidates = per_doc_candidates[doc_id]
                while cursor[doc_id] < len(candidates):
                    item = candidates[cursor[doc_id]]
                    cursor[doc_id] += 1
                    pos = (item.document_id, item.chunk_index)
                    if item.chunk_id in seen_chunk_ids or pos in seen_positions:
                        continue
                    chunk_len = min(len(item.content or ""), MAX_CONTEXT_CHUNK_LENGTH)
                    if final_items and (len(final_items) >= max_chunks or total_chars + chunk_len > MAX_COMPARATIVE_CONTEXT_CHARS):
                        continue
                    seen_chunk_ids.add(item.chunk_id)
                    seen_positions.add(pos)
                    final_items.append(item)
                    total_chars += chunk_len
                    progressed = True
                    break
                if len(final_items) >= max_chunks:
                    break
            if not progressed:
                break

        doc_rank = {doc_id: idx for idx, doc_id in enumerate(ordered_docs)}
        final_items.sort(key=lambda item: (doc_rank.get(item.document_id, 999), item.chunk_index))
        selected_profiles = [
            profiles_by_doc[doc_id]
            for doc_id in ordered_docs
            if doc_id in profiles_by_doc
        ][:MAX_PROFILE_PROMPT_DOCS]
        return final_items, selected_profiles

    def _expand_neighbor_chunks(self, seeds: list, question: str = "") -> list:
        """Expands contiguous chunks (same section or child subsections) within Groq token budget without duplicates."""
        if not seeds:
            return []

        fetcher = getattr(self._search_similar_chunks, "get_adjacent_chunks", None)
        if not callable(fetcher):
            return seeds

        # Activate tangential-seed pruning ONLY when the question targets a specific module/chapter/article/section
        # AND Seed #1 matches that section title with high confidence; general cross-cutting queries stay intact.
        focused_section_mode = _matches_specific_section_seed(question, seeds[0])
        active_seeds = seeds
        if focused_section_mode:
            top_seed = seeds[0]
            top_section = (top_seed.metadata or {}).get("section")
            active_seeds = [
                seed
                for seed in seeds
                if seed.chunk_id == top_seed.chunk_id
                or (
                    seed.document_id == top_seed.document_id
                    and _shares_module_family(top_section, (seed.metadata or {}).get("section"))
                )
            ]

        max_chunks = min(MAX_EXPANDED_CONTEXT_CHUNKS, MAX_CONTEXT_CHUNKS)
        seen_chunk_ids: set[str] = set()
        seen_positions: set[tuple[str, int]] = set()
        final_items: list = []
        total_chars = 0

        def try_add(item) -> bool:
            nonlocal total_chars
            pos = (item.document_id, item.chunk_index)
            if item.chunk_id in seen_chunk_ids or pos in seen_positions:
                return False
            chunk_len = min(len(item.content or ""), MAX_CONTEXT_CHUNK_LENGTH)
            if final_items and (len(final_items) >= max_chunks or total_chars + chunk_len > MAX_EXPANDED_CONTEXT_CHARS):
                return False
            seen_chunk_ids.add(item.chunk_id)
            seen_positions.add(pos)
            final_items.append(item)
            total_chars += chunk_len
            return True

        for seed in active_seeds:
            try_add(seed)

        # Choose top seeds to expand: in focused-section mode expand only the matched module seed;
        # otherwise expand top hit of each distinct document first, up to MAX_NEIGHBOR_SEEDS.
        if focused_section_mode:
            expansion_seeds = [active_seeds[0]]
        else:
            expansion_seeds = []
            seen_seed_docs: set[str] = set()
            for seed in active_seeds:
                if seed.document_id not in seen_seed_docs:
                    seen_seed_docs.add(seed.document_id)
                    expansion_seeds.append(seed)
                    if len(expansion_seeds) >= MAX_NEIGHBOR_SEEDS:
                        break
            if len(expansion_seeds) == 1 and len(active_seeds) > 1:
                second = active_seeds[1]
                if _cosine_of(second) >= max(self._min_similarity_score, 0.50):
                    expansion_seeds.append(second)

        for rank, seed in enumerate(expansion_seeds):
            if len(final_items) >= max_chunks or total_chars >= MAX_EXPANDED_CONTEXT_CHARS:
                break
            max_forward = 4 if rank == 0 else 2
            candidate_indices = [
                idx
                for idx in [seed.chunk_index - 1, *(seed.chunk_index + step for step in range(1, max_forward + 1))]
                if idx >= 0 and (seed.document_id, idx) not in seen_positions
            ]
            if not candidate_indices:
                continue

            adjacent = fetcher(document_id=seed.document_id, chunk_indices=candidate_indices)
            if not adjacent:
                continue

            by_index = {item.chunk_index: item for item in adjacent}
            seed_section = (seed.metadata or {}).get("section")

            # Optional backward chunk (-1) only if same section or parent section.
            prev_chunk = by_index.get(seed.chunk_index - 1)
            if prev_chunk is not None and _is_compatible_neighbor_section(
                seed_section,
                (prev_chunk.metadata or {}).get("section"),
                forward=False,
                step_distance=1,
            ):
                enriched_prev = replace(
                    prev_chunk,
                    score=round(max(self._min_similarity_score, seed.score - 0.01), 4),
                    metadata={
                        **(prev_chunk.metadata or {}),
                        "retrieval_channel": "neighbor",
                        "expanded_from_chunk": seed.chunk_index,
                    },
                )
                try_add(enriched_prev)

            # Contiguous forward chunks (+1..+4 for top seed while staying in module/child subsections).
            for step in range(1, max_forward + 1):
                nxt = by_index.get(seed.chunk_index + step)
                if nxt is None:
                    # Already present as a seed? Keep walking past it so subsequent module chunks still attach!
                    if (seed.document_id, seed.chunk_index + step) in seen_positions:
                        continue
                    break
                nxt_section = (nxt.metadata or {}).get("section")
                if not _is_compatible_neighbor_section(
                    seed_section,
                    nxt_section,
                    forward=True,
                    step_distance=step,
                ):
                    break
                enriched_nxt = replace(
                    nxt,
                    score=round(max(self._min_similarity_score, seed.score - 0.01 * step), 4),
                    metadata={
                        **(nxt.metadata or {}),
                        "retrieval_channel": "neighbor",
                        "expanded_from_chunk": seed.chunk_index,
                    },
                )
                if not try_add(enriched_nxt):
                    break

        # Order final chunks cleanly: highest-relevance document first, ascending chunk_index inside each document.
        doc_rank: dict[str, int] = {}
        for idx, seed in enumerate(seeds):
            doc_rank.setdefault(seed.document_id, idx)
        final_items.sort(key=lambda item: (doc_rank.get(item.document_id, 999), item.chunk_index))
        return final_items

    @staticmethod
    def _extract_source(result) -> AnswerSource:
        meta = result.metadata or {}
        raw_page = meta.get("page")
        page: int | None = None
        if isinstance(raw_page, int) and raw_page >= 1:
            page = raw_page
        elif isinstance(raw_page, str) and raw_page.isdigit() and int(raw_page) >= 1:
            page = int(raw_page)
        else:
            match = _PAGE_MARKER_RE.search(result.content or "")
            if match:
                page = int(match.group(1))

        raw_section = meta.get("section")
        section = raw_section.strip() if isinstance(raw_section, str) and raw_section.strip() else None
        raw_rrf = meta.get("rrf_score")
        rrf_score = float(raw_rrf) if isinstance(raw_rrf, (int, float)) else None

        return AnswerSource(
            document_id=result.document_id,
            chunk_id=result.chunk_id,
            content=result.content,
            score=result.score,
            filename=result.filename,
            chunk_index=result.chunk_index,
            page=page,
            section=section,
            rrf_score=rrf_score,
        )

    def _resolve_catalog_documents(self, document_ids: list[str] | None) -> list[tuple[str, str]]:
        lister = getattr(self._search_similar_chunks, "list_authorized_documents", None)
        if not callable(lister):
            return []
        authorized = lister(limit=MAX_CATALOG_DOCUMENTS)
        unique_selected = list(dict.fromkeys(doc_id for doc_id in (document_ids or []) if doc_id))
        if unique_selected:
            selected_set = set(unique_selected)
            by_id = {doc_id: fname for doc_id, fname in authorized if doc_id in selected_set}
            return [(doc_id, by_id[doc_id]) for doc_id in unique_selected if doc_id in by_id]
        return authorized

    def _prepare_catalog_context(
        self,
        question: str,
        document_ids: list[str] | None,
    ) -> tuple[list, list[str], list]:
        catalog_docs = self._resolve_catalog_documents(document_ids)
        if not catalog_docs:
            return [], [], []

        catalog_names = [fname.strip() if fname and fname.strip() else doc_id for doc_id, fname in catalog_docs]
        doc_context_fetcher = getattr(self._search_similar_chunks, "get_document_context", None)

        results: list = []
        seen_chunk_ids: set[str] = set()
        total_chars = 0
        max_chunks = min(MAX_EXPANDED_CONTEXT_CHUNKS, MAX_CONTEXT_CHUNKS)

        def try_add(item) -> bool:
            nonlocal total_chars
            if item.chunk_id in seen_chunk_ids:
                return False
            chunk_len = min(len(item.content or ""), MAX_CONTEXT_CHUNK_LENGTH)
            if results and (len(results) >= max_chunks or total_chars + chunk_len > MAX_EXPANDED_CONTEXT_CHARS):
                return False
            seen_chunk_ids.add(item.chunk_id)
            results.append(item)
            total_chars += chunk_len
            return True

        if len(catalog_docs) <= CATALOG_OVERVIEW_DOC_LIMIT and callable(doc_context_fetcher):
            per_doc_take = 2 if len(catalog_docs) <= 4 else 1
            all_doc_ids = [doc_id for doc_id, _ in catalog_docs]
            batched_chunks = doc_context_fetcher(document_ids=all_doc_ids, limit_per_document=10)
            by_doc: dict[str, list] = {}
            for item in batched_chunks:
                by_doc.setdefault(item.document_id, []).append(item)
            for doc_id, _ in catalog_docs:
                raw_chunks = by_doc.get(doc_id, [])
                substantive = [item for item in raw_chunks if not _is_low_substance_chunk(item)]
                substantive.sort(key=lambda item: (_structural_fact_density(item), -item.chunk_index), reverse=True)
                pool = substantive if substantive else raw_chunks
                for picked in pool[:per_doc_take]:
                    try_add(picked)
        else:
            # Scalable path for large libraries (>6 docs): full inventory in <document_catalog> plus top relevant hits.
            hits = self._filter_relevant_results(
                self._get_context(question, document_ids=document_ids, mode="qa"),
                mode="qa",
            )
            for hit in sorted(hits, key=_rank_priority, reverse=True)[:6]:
                try_add(hit)
            if not results and callable(doc_context_fetcher):
                top_doc_ids = [doc_id for doc_id, _ in catalog_docs[:CATALOG_OVERVIEW_DOC_LIMIT]]
                batched_chunks = doc_context_fetcher(document_ids=top_doc_ids, limit_per_document=6)
                by_doc = {}
                for item in batched_chunks:
                    by_doc.setdefault(item.document_id, []).append(item)
                for doc_id in top_doc_ids:
                    raw_chunks = by_doc.get(doc_id, [])
                    substantive = [item for item in raw_chunks if not _is_low_substance_chunk(item)]
                    pool = substantive if substantive else raw_chunks
                    if pool:
                        try_add(pool[0])

        catalog_doc_ids = [doc_id for doc_id, _ in catalog_docs]
        profiles_by_doc = self._fetch_authorized_profiles(document_ids=catalog_doc_ids, limit=MAX_CATALOG_DOCUMENTS)
        catalog_profiles = [
            profiles_by_doc[doc_id]
            for doc_id in catalog_doc_ids
            if doc_id in profiles_by_doc
        ][:MAX_PROFILE_PROMPT_DOCS]

        trimmed = [
            replace(result, content=result.content[:MAX_CONTEXT_CHUNK_LENGTH])
            for result in results[:MAX_CONTEXT_CHUNKS]
        ]
        return trimmed, catalog_names, catalog_profiles

    def _resolve_single_target_document(
        self,
        question: str,
        document_ids: list[str] | None,
        relevant_initial: list,
    ) -> tuple[str, str] | None:
        """Resolves a single unambiguous target document (pinned chip or strong title match) for multi-topic lookup."""
        unique_selected = list(dict.fromkeys(doc_id for doc_id in (document_ids or []) if doc_id))
        if len(unique_selected) >= 2:
            return None

        known_docs: dict[str, str] = {}
        lister = getattr(self._search_similar_chunks, "list_authorized_documents", None)
        if callable(lister):
            for doc_id, fname in lister(limit=MAX_CATALOG_DOCUMENTS):
                known_docs[doc_id] = fname or ""
        for item in relevant_initial:
            if item.document_id not in known_docs or not known_docs[item.document_id]:
                known_docs[item.document_id] = item.filename or ""

        if len(unique_selected) == 1:
            target_id = unique_selected[0]
            return target_id, known_docs.get(target_id, "")

        if not known_docs or self._is_multi_doc_evaluation_request(question):
            return None

        # Never collapse an explicitly plural / multi-document global query to a single document.
        q_norm = _normalize_ascii(question)
        if re.search(
            r"\b(?:los|las|estos|estas|todos\s+los|todas\s+las|ambos|ambas)\s+"
            r"(?:documentos|manuales|archivos|fuentes|opciones|alternativas)\b",
            q_norm,
        ):
            return None

        q_tokens = {tok for tok in _token_set(q_norm) if tok not in _TITLE_STOPWORDS}
        scored: list[tuple[float, int, str, str]] = []
        for doc_id, fname in known_docs.items():
            if not fname:
                continue
            f_tokens = {
                tok
                for tok in _token_set(re.sub(r"\.[a-z0-9]{1,5}$", "", fname, flags=re.IGNORECASE))
                if tok not in _TITLE_STOPWORDS
            }
            matched_count = len(q_tokens & f_tokens)
            # Require at least 2 matching title tokens in global scope so a 1-word generic filename
            # (e.g. "manual.md") cannot hijack a cross-document topic question.
            if matched_count < 2:
                continue
            scored.append((_title_overlap_score(question, fname), matched_count, doc_id, fname))

        scored.sort(key=lambda entry: (entry[0], entry[1]), reverse=True)
        if not scored or scored[0][0] < 0.50:
            return None
        if len(scored) >= 2 and (scored[0][0] - scored[1][0]) < 0.15:
            return None
        return scored[0][2], scored[0][3]

    def _prepare_multitopic_context(
        self,
        question: str,
        document_ids: list[str] | None,
        relevant_initial: list,
    ) -> list | None:
        """Executes CPU-batched subtopic retrieval on a single target document within conservative Groq limits."""
        target = self._resolve_single_target_document(question, document_ids, relevant_initial)
        if target is None:
            return None
        target_doc_id, target_filename = target

        subtopics = _extract_multitopic_subqueries(question, target_filename)
        if len(subtopics) < 2:
            return None

        batch_executor = getattr(self._search_similar_chunks, "execute_batch", None)
        if callable(batch_executor):
            raw_per_topic = batch_executor(subtopics, document_ids=[target_doc_id], per_query_limit=3)
        else:
            raw_per_topic = [
                self._search_similar_chunks.execute(subtopic, document_ids=[target_doc_id])
                for subtopic in subtopics
            ]

        target_initial = [item for item in relevant_initial if item.document_id == target_doc_id]
        base_score = (
            max(_cosine_of(item) for item in target_initial)
            if target_initial
            else max((_cosine_of(item) for item in relevant_initial), default=self._min_similarity_score)
        )

        structured_cache: list | None = None

        def load_structured_pool() -> list:
            nonlocal structured_cache
            if structured_cache is not None:
                return structured_cache
            collected: list = []
            seen_idx: set[int] = set()
            st_fetcher = getattr(self._search_similar_chunks, "get_structured_chunks", None)
            if callable(st_fetcher):
                try:
                    st_items = st_fetcher(document_ids=[target_doc_id], limit_per_document=6, query_text=question)
                except TypeError:
                    st_items = st_fetcher(document_ids=[target_doc_id], limit_per_document=6)
                for item in st_items:
                    if item.chunk_index not in seen_idx and not _is_low_substance_chunk(item):
                        seen_idx.add(item.chunk_index)
                        collected.append(item)
            ctx_fetcher = getattr(self._search_similar_chunks, "get_document_context", None)
            if callable(ctx_fetcher) and not collected:
                for item in ctx_fetcher(document_ids=[target_doc_id], limit_per_document=36):
                    if item.chunk_index not in seen_idx and not _is_low_substance_chunk(item):
                        seen_idx.add(item.chunk_index)
                        collected.append(item)
            collected.sort(key=lambda item: (_structural_fact_density(item), -item.chunk_index), reverse=True)
            structured_cache = collected
            return structured_cache

        per_topic_candidates: list[list] = []
        matched_topics = 0
        for subtopic, raw_hits in zip(subtopics, raw_per_topic, strict=False):
            filtered = self._filter_relevant_results(raw_hits, mode="qa")
            filtered = [item for item in filtered if item.document_id == target_doc_id]
            filtered.sort(key=_rank_priority, reverse=True)
            substantive = [item for item in filtered if not _is_low_substance_chunk(item)]
            fallback = [item for item in filtered if _is_low_substance_chunk(item)]
            candidates = [*substantive, *fallback]

            sub_tokens = _query_content_tokens(subtopic)
            if not candidates and sub_tokens:
                matching_structured = [
                    item
                    for item in load_structured_pool()
                    if len(_token_set(f"{(item.metadata or {}).get('section') or ''} {item.content or ''}") & sub_tokens) >= 1
                ]
                if matching_structured:
                    matching_structured.sort(
                        key=lambda item: (_structural_fact_density(item, sub_tokens), -item.chunk_index),
                        reverse=True,
                    )
                    top_st = replace(
                        matching_structured[0],
                        score=round(max(self._min_similarity_score, base_score - 0.02), 4),
                        metadata={**(matching_structured[0].metadata or {}), "retrieval_channel": "structured"},
                    )
                    candidates = [top_st]

            if candidates:
                matched_topics += 1
            per_topic_candidates.append(candidates)

        if matched_topics < 2:
            return None

        max_chunks = min(MAX_EXPANDED_CONTEXT_CHUNKS, MAX_CONTEXT_CHUNKS)
        final_items: list = []
        seen_chunk_ids: set[str] = set()
        seen_positions: set[tuple[str, int]] = set()
        total_chars = 0

        def try_add(item) -> bool:
            nonlocal total_chars
            pos = (item.document_id, item.chunk_index)
            if item.chunk_id in seen_chunk_ids or pos in seen_positions:
                return False
            chunk_len = min(len(item.content or ""), MAX_CONTEXT_CHUNK_LENGTH)
            if final_items and (len(final_items) >= max_chunks or total_chars + chunk_len > MAX_EXPANDED_CONTEXT_CHARS):
                return False
            seen_chunk_ids.add(item.chunk_id)
            seen_positions.add(pos)
            final_items.append(item)
            total_chars += chunk_len
            return True

        # Round-robin across all subtopics so every requested aspect is represented within budget.
        cursors = [0] * len(per_topic_candidates)
        while len(final_items) < max_chunks:
            progressed = False
            for idx, pool in enumerate(per_topic_candidates):
                while cursors[idx] < len(pool):
                    candidate = pool[cursors[idx]]
                    cursors[idx] += 1
                    if try_add(candidate):
                        progressed = True
                        break
                if len(final_items) >= max_chunks:
                    break
            if not progressed:
                break

        # Top up with any remaining substantive initial hits on the same document if budget remains.
        for item in sorted(target_initial, key=_rank_priority, reverse=True):
            if len(final_items) >= max_chunks:
                break
            if not _is_low_substance_chunk(item):
                try_add(item)

        final_items.sort(key=lambda item: item.chunk_index)
        return final_items

    def _prepare_context_and_mode(
        self,
        question: str,
        document_ids: list[str] | None,
    ) -> tuple[list, str, list[str] | None, list | None]:
        if self._is_summary_request(question) and document_ids:
            results = self._get_context(question, document_ids=document_ids, mode="summary")
            trimmed = [
                replace(result, content=result.content[:MAX_CONTEXT_CHUNK_LENGTH])
                for result in results[:MAX_CONTEXT_CHUNKS]
            ]
            return trimmed, "summary", None, None

        if self._is_catalog_request(question):
            catalog_results, catalog_names, catalog_profiles = self._prepare_catalog_context(
                question,
                document_ids=document_ids,
            )
            if catalog_names:
                return catalog_results, "catalog", catalog_names, catalog_profiles or None

        results = self._get_context(question, document_ids=document_ids, mode="qa")
        results = self._filter_relevant_results(results, mode="qa")
        if self._is_multi_doc_evaluation_request(question):
            comparative = self._prepare_comparative_context(
                question,
                document_ids=document_ids,
                relevant_initial=results,
            )
            if comparative:
                comp_items, comp_profiles = comparative
                trimmed = [
                    replace(result, content=result.content[:MAX_CONTEXT_CHUNK_LENGTH])
                    for result in comp_items[:MAX_CONTEXT_CHUNKS]
                ]
                resolved_mode = "comparative" if self._is_comparison_request(question) else "evaluation"
                return trimmed, resolved_mode, None, comp_profiles or None

        if results:
            multitopic = self._prepare_multitopic_context(
                question,
                document_ids=document_ids,
                relevant_initial=results,
            )
            if multitopic:
                trimmed = [
                    replace(result, content=result.content[:MAX_CONTEXT_CHUNK_LENGTH])
                    for result in multitopic[:MAX_CONTEXT_CHUNKS]
                ]
                return trimmed, "qa", None, None
            seeds = self._balance_results_by_document(results, document_ids=document_ids, question=question)
            results = self._expand_neighbor_chunks(seeds, question=question)
        trimmed = [
            replace(result, content=result.content[:MAX_CONTEXT_CHUNK_LENGTH])
            for result in results[:MAX_CONTEXT_CHUNKS]
        ]
        return trimmed, "qa", None, None

    def _invoke_llm(
        self,
        question: str,
        results: list,
        history: list,
        mode: str,
        catalog_documents: list[str] | None,
        document_profiles: list | None = None,
    ) -> str:
        extra_kwargs: dict[str, object] = {}
        if catalog_documents:
            extra_kwargs["catalog_documents"] = catalog_documents
        if document_profiles:
            extra_kwargs["document_profiles"] = document_profiles
        if extra_kwargs:
            try:
                return self._llm_provider.answer_with_context(
                    question,
                    results,
                    history=history,
                    mode=mode,
                    **extra_kwargs,
                )
            except TypeError:
                if catalog_documents and document_profiles:
                    try:
                        return self._llm_provider.answer_with_context(
                            question,
                            results,
                            history=history,
                            mode=mode,
                            catalog_documents=catalog_documents,
                        )
                    except TypeError:
                        pass
        return self._llm_provider.answer_with_context(
            question,
            results,
            history=history,
            mode=mode,
        )

    def _stream_llm(
        self,
        stream_fn,
        question: str,
        results: list,
        history: list,
        mode: str,
        catalog_documents: list[str] | None,
        document_profiles: list | None = None,
    ) -> Iterator[str]:
        extra_kwargs: dict[str, object] = {}
        if catalog_documents:
            extra_kwargs["catalog_documents"] = catalog_documents
        if document_profiles:
            extra_kwargs["document_profiles"] = document_profiles
        if extra_kwargs:
            try:
                return stream_fn(
                    question,
                    results,
                    history=history,
                    mode=mode,
                    **extra_kwargs,
                )
            except TypeError:
                if catalog_documents and document_profiles:
                    try:
                        return stream_fn(
                            question,
                            results,
                            history=history,
                            mode=mode,
                            catalog_documents=catalog_documents,
                        )
                    except TypeError:
                        pass
        return stream_fn(question, results, history=history, mode=mode)

    def _get_lifecycle_warnings(self, document_ids: list[str] | None) -> list[dict]:
        if not document_ids:
            return []
        fetcher = getattr(self._search_similar_chunks, "get_lifecycle_warnings", None)
        if not callable(fetcher):
            return []
        try:
            warnings = fetcher(document_ids)
        except Exception:
            return []
        return [item for item in (warnings or []) if isinstance(item, dict)]

    @staticmethod
    def _format_lifecycle_notice(lifecycle_warnings: list[dict]) -> str:
        if not lifecycle_warnings:
            return ""
        lines: list[str] = []
        for warning in lifecycle_warnings:
            status_code = str(warning.get("lifecycle_status") or "").upper()
            status_label = "Borrador" if status_code == "DRAFT" else "Obsoleta"
            filename = str(warning.get("filename") or warning.get("document_id") or "documento")
            version_number = int(warning.get("version_number") or 1)
            active_version = warning.get("active_version_number")
            active_filename = warning.get("active_filename")
            if active_version and active_filename:
                lines.append(
                    f"> **Aviso de vigencia:** Estás consultando una versión **{status_label}** "
                    f"(`{filename}`, v{version_number}). La versión vigente actual es **v{active_version}** (`{active_filename}`)."
                )
            else:
                lines.append(
                    f"> **Aviso de vigencia:** Estás consultando una versión **{status_label}** "
                    f"(`{filename}`, v{version_number}) seleccionada manualmente."
                )
        return "\n".join(lines) + "\n\n"

    def execute(
        self,
        question: str,
        session_id: str | None = None,
        document_ids: list[str] | None = None,
    ) -> ChatAnswer:
        history = []
        if session_id and self._chat_history_repository:
            history = self._chat_history_repository.get_user_history(session_id, limit=MAX_HISTORY_MESSAGES)

        lifecycle_warnings = self._get_lifecycle_warnings(document_ids)
        notice_prefix = self._format_lifecycle_notice(lifecycle_warnings)

        try:
            results, mode, catalog_documents, document_profiles = self._prepare_context_and_mode(
                question,
                document_ids=document_ids,
            )
            if not results and not catalog_documents and not document_profiles:
                answer = f"{notice_prefix}{INSUFFICIENT_EVIDENCE_ANSWER}" if notice_prefix else INSUFFICIENT_EVIDENCE_ANSWER
                if session_id and self._chat_history_repository:
                    self._chat_history_repository.save_turn(session_id, question, answer, [])
                return ChatAnswer(
                    answer=answer,
                    sources=[],
                    provider_status="insufficient_evidence",
                    lifecycle_warnings=lifecycle_warnings,
                )

            answer = self._invoke_llm(
                question,
                results,
                history=history,
                mode=mode,
                catalog_documents=catalog_documents,
                document_profiles=document_profiles,
            )
        except ExternalServiceError as exc:
            return ChatAnswer(
                answer=ASSISTANT_ERROR_ANSWER,
                sources=[],
                provider_status=exc.provider_status,
                lifecycle_warnings=lifecycle_warnings,
            )

        if notice_prefix:
            answer = f"{notice_prefix}{answer}"
        sources = [self._extract_source(result) for result in results]

        if session_id and self._chat_history_repository:
            self._chat_history_repository.save_turn(session_id, question, answer, sources)

        return ChatAnswer(answer=answer, sources=sources, lifecycle_warnings=lifecycle_warnings)

    def execute_stream(
        self,
        question: str,
        session_id: str | None = None,
        document_ids: list[str] | None = None,
    ) -> Iterator[tuple[str, object]]:
        """Yields real-time SSE tuples: ('meta', {'provider_status', 'sources', 'lifecycle_warnings'}), ('delta', text), ('done', full_text)."""
        history = []
        if session_id and self._chat_history_repository:
            history = self._chat_history_repository.get_user_history(session_id, limit=MAX_HISTORY_MESSAGES)

        lifecycle_warnings = self._get_lifecycle_warnings(document_ids)
        notice_prefix = self._format_lifecycle_notice(lifecycle_warnings)

        try:
            results, mode, catalog_documents, document_profiles = self._prepare_context_and_mode(
                question,
                document_ids=document_ids,
            )
        except ExternalServiceError as exc:
            meta_err: dict[str, object] = {"provider_status": exc.provider_status, "sources": []}
            if lifecycle_warnings:
                meta_err["lifecycle_warnings"] = lifecycle_warnings
            yield ("meta", meta_err)
            yield ("delta", ASSISTANT_ERROR_ANSWER)
            yield ("done", ASSISTANT_ERROR_ANSWER)
            return

        if not results and not catalog_documents and not document_profiles:
            full_insufficient = (
                f"{notice_prefix}{INSUFFICIENT_EVIDENCE_ANSWER}" if notice_prefix else INSUFFICIENT_EVIDENCE_ANSWER
            )
            meta_insuff: dict[str, object] = {"provider_status": "insufficient_evidence", "sources": []}
            if lifecycle_warnings:
                meta_insuff["lifecycle_warnings"] = lifecycle_warnings
            yield ("meta", meta_insuff)
            yield ("delta", full_insufficient)
            if session_id and self._chat_history_repository:
                self._chat_history_repository.save_turn(session_id, question, full_insufficient, [])
            yield ("done", full_insufficient)
            return

        sources = [self._extract_source(result) for result in results]
        meta_ok: dict[str, object] = {"provider_status": "ok", "sources": sources}
        if lifecycle_warnings:
            meta_ok["lifecycle_warnings"] = lifecycle_warnings
        yield ("meta", meta_ok)

        chunks_emitted: list[str] = []
        if notice_prefix:
            chunks_emitted.append(notice_prefix)
            yield ("delta", notice_prefix)

        stream_fn = getattr(self._llm_provider, "stream_answer_with_context", None)
        try:
            if callable(stream_fn):
                for delta in self._stream_llm(
                    stream_fn,
                    question,
                    results,
                    history=history,
                    mode=mode,
                    catalog_documents=catalog_documents,
                    document_profiles=document_profiles,
                ):
                    if delta:
                        chunks_emitted.append(delta)
                        yield ("delta", delta)
            else:
                full = self._invoke_llm(
                    question,
                    results,
                    history=history,
                    mode=mode,
                    catalog_documents=catalog_documents,
                    document_profiles=document_profiles,
                )
                chunks_emitted.append(full)
                yield ("delta", full)
        except ExternalServiceError:
            if not chunks_emitted or (notice_prefix and chunks_emitted == [notice_prefix]):
                chunks_emitted.append(ASSISTANT_ERROR_ANSWER)
                yield ("delta", ASSISTANT_ERROR_ANSWER)

        full_answer = "".join(chunks_emitted)
        if session_id and self._chat_history_repository:
            self._chat_history_repository.save_turn(session_id, question, full_answer, sources)
        yield ("done", full_answer)

    def _get_context(
        self,
        question: str,
        document_ids: list[str] | None,
        mode: str,
    ):
        if mode == "summary" and document_ids:
            document_context = self._search_similar_chunks.get_document_context(
                document_ids=document_ids,
                limit_per_document=16,
            )
            if document_context:
                return document_context
        return self._search_similar_chunks.execute(question, document_ids=document_ids)

    def _is_summary_request(self, question: str) -> bool:
        normalized = _normalize_ascii(question)
        return any(keyword in normalized for keyword in SUMMARY_KEYWORDS)

    def _is_catalog_request(self, question: str) -> bool:
        normalized = _normalize_ascii(question)
        return any(keyword in normalized for keyword in CATALOG_KEYWORDS)

    def _is_comparison_request(self, question: str) -> bool:
        normalized = _normalize_ascii(question)
        return any(keyword in normalized for keyword in COMPARE_KEYWORDS)

    def _is_evaluation_request(self, question: str) -> bool:
        return bool(_MULTI_DOC_EVALUATION_RE.search(_normalize_ascii(question)))

    def _is_multi_doc_evaluation_request(self, question: str) -> bool:
        return self._is_comparison_request(question) or self._is_evaluation_request(question)
