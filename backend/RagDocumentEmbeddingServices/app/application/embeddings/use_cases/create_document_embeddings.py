from dataclasses import dataclass
from math import isfinite
from pathlib import Path
import re

from app.application.embeddings.ports.embedding_provider import EmbeddingProvider
from app.application.embeddings.ports.vector_repository import VectorRepository
from app.domain.embeddings import DocumentChunk
from app.shared.constants import EMBEDDING_BATCH_SIZE, EMBEDDING_DIMENSIONS, MAX_DOCUMENT_CHUNKS
from app.shared.errors import ExternalServiceError, ExtractionError

PAGE_MARKER_RE = re.compile(r"^\[page\s+(\d+)\]$", re.IGNORECASE)
HEADING_RE = re.compile(r"^(#{1,6})\s+(.+?)\s*#*$")
BOLD_LINE_RE = re.compile(r"^(?:\*\*(.+?)\*\*|__(.+?)__)$")
MODULE_HEADING_RE = re.compile(
    r"^(m[oó]dulo|cap[ií]tulo|unidad|bloque|parte|tema|secci[oó]n)\s+(?:\d+(?:\.\d+)*|[IVXLCDM]+)?(?:\s*[:.\-–—]\s*|\s+)(.+)$",
    re.IGNORECASE,
)
SUBSECTION_NUMBERED_RE = re.compile(r"^(\d+(?:\.\d+){1,3})\.?\s+([A-ZÁÉÍÓÚÑÜ].+)$")
NUMBERED_SUBTOPIC_RE = re.compile(r"^\d+(?:\.\d+)*[.)]\s+")
MULTI_LEVEL_PREFIX_RE = re.compile(r"^\d+\.\d+(?:\.\d+)*\.?\s+")
ALPHA_WORD_RE = re.compile(r"[A-Za-zÁÉÍÓÚÑÜáéíóúñü]+")
SENTENCE_BOUNDARY_RE = re.compile(r"(?<=[.!?])\s+")
INLINE_BOLD_RE = re.compile(r"(?:\*\*([^*\n]+?)\*\*|__([^_\n]+?)__)")
RESIDUAL_HTML_TAG_RE = re.compile(
    r"</?(?:sup|sub|span|b|strong|i|em|u|small|mark|br|font|p|div)\b[^>]*>",
    re.IGNORECASE,
)
OCR_GLUED_DIGIT_RE = re.compile(
    r"(?:\b\d+[A-ZÁÉÍÓÚÑÜ]{3,}\b|\b(?!(?:ISO|IFRS|NIIF|UNE|RFC|RVOE)\d)[A-ZÁÉÍÓÚÑÜ]{3,}\d+\b)"
)
DUPLICATED_UPPER_WORD_RE = re.compile(r"^\b([A-ZÁÉÍÓÚÑÜ]{2,})\s+\1\b")
KNOWN_DOC_EXTENSIONS = {".md", ".markdown", ".pdf", ".docx", ".doc", ".txt", ".csv", ".pptx", ".xlsx", ".html", ".htm"}

MAX_SECTION_PATH_LENGTH = 160
MAX_DOC_LABEL_LENGTH = 80
MICRO_CHUNK_MERGE_THRESHOLD = 420
SECTION_PREFIX_TEMPLATE = "[Sección: {section}]\n"
DOC_AND_SECTION_PREFIX_TEMPLATE = "[Documento: {doc} | Sección: {section}]\n"
DOC_ONLY_PREFIX_TEMPLATE = "[Documento: {doc}]\n"
_MINOR_HEADING_KEYWORDS = {"tema", "sección", "seccion"}
_GENERIC_SINGLE_WORD_BADGES = {
    "online",
    "presencial",
    "semipresencial",
    "hibrido",
    "híbrido",
    "eude",
    "experiencia",
    "ranking",
    "rankings",
    "top",
    "business",
    "school",
    "live",
    "new",
    "nuevo",
    "portada",
    "espana",
    "españa",
    "madrid",
}


@dataclass(frozen=True)
class _TextSegment:
    content: str
    page: int | None
    section: str | None


@dataclass(frozen=True)
class _RawSegment:
    body: str
    page: int | None
    section: str | None
    module_root: str | None = None
    is_explicit_md: bool = False


@dataclass(frozen=True)
class _StructuredBlock:
    text: str
    page: int | None
    section: str | None
    is_heading: bool
    heading_level: int | None = None
    module_root: str | None = None
    is_explicit_md: bool = False


def _clean_heading_title(raw: str) -> str:
    cleaned = RESIDUAL_HTML_TAG_RE.sub(" ", raw).strip()
    bold_match = BOLD_LINE_RE.match(cleaned)
    if bold_match:
        cleaned = (bold_match.group(1) or bold_match.group(2) or "").strip()
    cleaned = INLINE_BOLD_RE.sub(lambda m: (m.group(1) or m.group(2) or "").strip(), cleaned)
    cleaned = cleaned.strip("*_")
    cleaned = re.sub(r"\s+", " ", cleaned).strip(" \t-")
    return cleaned


def _is_noise_heading(title: str, *, explicit_md: bool = False) -> bool:
    """Rejects PDF->MD OCR junk, bare numbers, and generic badge stamps from becoming section headings.

    Preserves legitimate headings and valid alphanumeric codes (ARTÍCULO 5, ANEXO 1, ISO 9001, RVOE 20252202).
    """
    if not title or len(title) > 130:
        return True
    alpha_words = ALPHA_WORD_RE.findall(title)
    if not alpha_words:
        return True
    if OCR_GLUED_DIGIT_RE.search(title):
        return True
    if DUPLICATED_UPPER_WORD_RE.match(title):
        return True

    tokens = title.split()
    letters = [ch for ch in title if ch.isalpha()]
    is_all_caps = bool(letters) and (sum(1 for ch in letters if ch.isupper()) / len(letters)) >= 0.85

    if len(tokens) == 1:
        lower_tok = tokens[0].lower()
        if lower_tok in _GENERIC_SINGLE_WORD_BADGES:
            return True
        # Short single-word ALL-CAPS acronyms/stamps (e.g. EUDE, OCDE, KPI, FSO, MBA) are never parent sections.
        if is_all_caps and len(letters) <= 5:
            return True
        # Reject single-word non-Markdown headings completely (explicit Markdown like "###### Docente" is kept).
        if not explicit_md:
            return True

    return False


def _is_all_caps_major(candidate: str) -> bool:
    """True for standalone ALL-CAPS module titles (with optional numeric prefix) without matching short acronyms."""
    if len(candidate) > 120 or MULTI_LEVEL_PREFIX_RE.match(candidate) or _is_noise_heading(candidate):
        return False
    letters = [ch for ch in candidate if ch.isalpha()]
    alpha_words = ALPHA_WORD_RE.findall(candidate)
    if len(letters) < 10 or len(alpha_words) < 2:
        return False
    uppercase_ratio = sum(1 for ch in letters if ch.isupper()) / len(letters)
    return uppercase_ratio >= 0.85


def _is_explicit_major_module(candidate: str) -> bool:
    match = MODULE_HEADING_RE.match(candidate)
    if not match or len(candidate) > 130 or _is_noise_heading(candidate, explicit_md=True):
        return False
    return match.group(1).lower() not in _MINOR_HEADING_KEYWORDS


def _detect_heading(line: str) -> tuple[int, str, bool, bool] | None:
    """Detects Markdown, module, ALL-CAPS (including numeric prefixes), bold, and multi-level numbered headings.

    Returns (level, title, is_major_module, is_explicit_md) or None.
    """
    stripped = line.strip()
    if not stripped:
        return None

    md_match = HEADING_RE.match(stripped)
    if md_match:
        title = _clean_heading_title(md_match.group(2))
        if title and not _is_noise_heading(title, explicit_md=True):
            raw_level = len(md_match.group(1))
            is_major = raw_level <= 2 and (_is_explicit_major_module(title) or _is_all_caps_major(title))
            return raw_level, title, is_major, True
        return None

    # Exclude tables, list items, blockquotes, URLs, fences, and very long lines.
    if (
        len(stripped) > 140
        or stripped.startswith(("|", "- ", "* ", "+ ", "• ", "> ", "```", "~~~", "http://", "https://"))
    ):
        return None

    bold_match = BOLD_LINE_RE.match(stripped)
    is_bold_line = bold_match is not None
    candidate = _clean_heading_title(stripped)
    if not candidate or candidate.endswith((",", ";", "?", "!")) or _is_noise_heading(candidate, explicit_md=False):
        return None

    # Sentences normally end with a period; headings rarely do.
    if candidate.endswith("."):
        return None

    # 1. Explicit module / chapter / unit / section headers.
    module_match = MODULE_HEADING_RE.match(candidate)
    if module_match and len(candidate) <= 130:
        keyword = module_match.group(1).lower()
        is_major = keyword not in _MINOR_HEADING_KEYWORDS
        level = 2 if is_major else 3
        return level, candidate, is_major, False

    # 2. ALL-CAPS standalone headings (e.g. "5 FINANCIACIÓN ALTERNATIVA Y GESTIÓN DE TESORERÍA").
    # Guard against short acronyms like OCDE, PYMES, EBITDA, KPI by requiring >= 10 letters and >= 2 words.
    letters = [ch for ch in candidate if ch.isalpha()]
    alpha_words = ALPHA_WORD_RE.findall(candidate)
    if len(candidate) <= 120 and len(letters) >= 10 and len(alpha_words) >= 2:
        uppercase_ratio = sum(1 for ch in letters if ch.isupper()) / len(letters)
        if uppercase_ratio >= 0.85:
            is_sub = bool(MULTI_LEVEL_PREFIX_RE.match(candidate))
            return (3 if is_sub else 2), candidate, (not is_sub), False

    # 3. Bold standalone lines (e.g. "**1. Financiación bancaria**", "**Requisitos generales**").
    if is_bold_line and len(letters) >= 6 and len(candidate) <= 110 and not candidate.endswith(":"):
        level = 4 if MULTI_LEVEL_PREFIX_RE.match(candidate) else 3
        return level, candidate, False, False

    # 4. Multi-level numbered subsection headings (e.g. "5.1 Financiación bancaria", "2.3.1 Liquidez").
    sub_match = SUBSECTION_NUMBERED_RE.match(candidate)
    if sub_match and len(candidate) <= 105 and not candidate.endswith(":"):
        prefix = sub_match.group(1)
        depth = prefix.count(".")
        level = min(6, 2 + depth)
        return level, candidate, False, False

    return None


def _format_document_label(metadata: dict | None) -> str | None:
    if not isinstance(metadata, dict):
        return None
    raw_name = metadata.get("filename")
    if not isinstance(raw_name, str) or not raw_name.strip():
        return None
    base = Path(raw_name.strip()).name
    suffix = Path(base).suffix.lower()
    stem = base[: -len(suffix)] if suffix in KNOWN_DOC_EXTENSIONS else base
    cleaned = re.sub(r"[-_]+", " ", stem)
    cleaned = re.sub(r"\s+", " ", cleaned).strip()
    if not cleaned:
        return None
    return cleaned[:MAX_DOC_LABEL_LENGTH].rstrip()


def _format_section_path(stack: list[tuple[int, str, bool]]) -> str | None:
    if not stack:
        return None
    titles = [title for _, title, _ in stack if title]
    if not titles:
        return None
    full = " > ".join(titles)
    if len(full) <= MAX_SECTION_PATH_LENGTH:
        return full

    # Preserve deepest heading and as many ancestors as fit cleanly within MAX_SECTION_PATH_LENGTH.
    deepest = titles[-1]
    if len(deepest) >= MAX_SECTION_PATH_LENGTH:
        return deepest[:MAX_SECTION_PATH_LENGTH].rstrip()

    kept = [deepest]
    remaining = MAX_SECTION_PATH_LENGTH - len(deepest)
    for ancestor in reversed(titles[:-1]):
        needed = len(ancestor) + 3  # " > "
        if needed <= remaining:
            kept.append(ancestor)
            remaining -= needed
        else:
            break
    kept.reverse()
    return " > ".join(kept)


def _current_module_root(stack: list[tuple[int, str, bool]]) -> str | None:
    """Returns the section path up to the active major module (if any) for grouping subtopics."""
    for idx in range(len(stack) - 1, -1, -1):
        if stack[idx][2]:
            return _format_section_path(stack[: idx + 1])
    return None


def _context_prefix(section: str | None, document_label: str | None) -> str:
    if document_label and section:
        return DOC_AND_SECTION_PREFIX_TEMPLATE.format(doc=document_label, section=section)
    if document_label:
        return DOC_ONLY_PREFIX_TEMPLATE.format(doc=document_label)
    if section:
        return SECTION_PREFIX_TEMPLATE.format(section=section)
    return ""


def _apply_section_context(
    content: str,
    section: str | None,
    document_label: str | None = None,
    *,
    include_doc_without_section: bool = False,
) -> str:
    if document_label and (section or include_doc_without_section):
        prefix = _context_prefix(section, document_label)
        return f"{prefix}{content}" if prefix else content
    if not section:
        return content
    first_line = content.split("\n", 1)[0].strip()
    normalized_first = re.sub(r"^[#*_\s]+|[#*_\s]+$", "", first_line).lower()
    if " > " not in section and section.lower() in normalized_first:
        return content
    return f"{SECTION_PREFIX_TEMPLATE.format(section=section)}{content}"


class CreateDocumentEmbeddings:
    def __init__(
        self,
        embedding_provider: EmbeddingProvider,
        vector_repository: VectorRepository,
        chunk_size: int,
        chunk_overlap: int,
        embedding_model: str,
    ) -> None:
        self._embedding_provider = embedding_provider
        self._vector_repository = vector_repository
        self._chunk_size = chunk_size
        self._chunk_overlap = chunk_overlap
        self._embedding_model = embedding_model

    def execute(self, document_id: str, text: str, metadata: dict | None = None) -> list[DocumentChunk]:
        base_metadata = dict(metadata) if metadata else None
        document_label = _format_document_label(base_metadata)
        chunks: list[DocumentChunk] = []
        for index, segment in enumerate(self._split_structured(text, document_label=document_label)):
            chunk_metadata: dict | None = dict(base_metadata) if base_metadata is not None else None
            if segment.page is not None or segment.section is not None:
                chunk_metadata = dict(chunk_metadata or {})
                if segment.page is not None:
                    chunk_metadata["page"] = segment.page
                if segment.section is not None:
                    chunk_metadata["section"] = segment.section
            chunks.append(
                DocumentChunk(
                    document_id=document_id,
                    chunk_index=index,
                    content=segment.content,
                    metadata=chunk_metadata,
                )
            )
        vectors = []
        for start in range(0, len(chunks), EMBEDDING_BATCH_SIZE):
            batch = [chunk.content for chunk in chunks[start:start + EMBEDDING_BATCH_SIZE]]
            embeddings = self._embedding_provider.embed_batch(batch)
            if len(embeddings) != len(batch) or any(
                len(vector) != EMBEDDING_DIMENSIONS or not all(isfinite(value) for value in vector)
                for vector in embeddings
            ):
                raise ExternalServiceError("Embedding provider returned invalid vectors.")
            vectors.extend(embeddings)
        self._vector_repository.replace_document_chunks(
            document_id=document_id,
            chunks=chunks,
            vectors=vectors,
            embedding_model=self._embedding_model,
        )
        return chunks

    def _split_text(self, text: str) -> list[str]:
        return [segment.content for segment in self._split_structured(text)]

    def _effective_body_limit(self, section: str | None, document_label: str | None = None) -> int:
        prefix = _context_prefix(section, document_label)
        if not prefix:
            return self._chunk_size
        return max(120, self._chunk_size - len(prefix))

    @staticmethod
    def _is_numbered_module_subtopic(section: str | None) -> bool:
        if not section:
            return False
        leaf = section.split(" > ")[-1].strip()
        return bool(NUMBERED_SUBTOPIC_RE.match(leaf) and not MULTI_LEVEL_PREFIX_RE.match(leaf))

    def _merge_micro_segments(
        self,
        raw_segments: list[_RawSegment],
        *,
        document_label: str | None,
    ) -> list[_RawSegment]:
        """Merges consecutive short segments belonging to the same exact section or numbered subtopics of a module.

        Never merges or overwrites independent explicit Markdown headings (e.g. Datos Clave, Docente, 2.3., 3.3.).
        """
        if len(raw_segments) <= 1:
            return raw_segments

        merged: list[_RawSegment] = []
        for seg in raw_segments:
            if not merged:
                merged.append(seg)
                continue

            prev = merged[-1]
            same_page = prev.page == seg.page
            same_exact_section = prev.section is not None and prev.section == seg.section
            same_module_subtopic = (
                prev.module_root is not None
                and seg.module_root is not None
                and prev.module_root == seg.module_root
                and self._is_numbered_module_subtopic(seg.section)
            )
            short_enough_to_merge = (
                len(prev.body) < MICRO_CHUNK_MERGE_THRESHOLD
                or len(seg.body) < MICRO_CHUNK_MERGE_THRESHOLD
            )

            if same_page and (same_exact_section or (same_module_subtopic and short_enough_to_merge)):
                target_section = prev.section if same_exact_section else prev.module_root
                body_limit = self._effective_body_limit(target_section, document_label)
                candidate_body = f"{prev.body}\n\n{seg.body}".strip()
                if len(candidate_body) <= body_limit:
                    merged[-1] = _RawSegment(
                        body=candidate_body,
                        page=prev.page,
                        section=target_section,
                        module_root=prev.module_root,
                        is_explicit_md=prev.is_explicit_md,
                    )
                    continue

            merged.append(seg)
        return merged

    def _split_structured(self, text: str, document_label: str | None = None) -> list[_TextSegment]:
        cleaned = text.strip()
        if not cleaned:
            raise ExtractionError("Document contains no extractable text.")

        blocks = self._extract_blocks(cleaned)
        if not blocks:
            raise ExtractionError("Document contains no extractable text.")

        raw_segments: list[_RawSegment] = []
        current_parts: list[str] = []
        current_len = 0
        current_page: int | None = None
        current_section: str | None = None
        current_module_root: str | None = None
        current_is_explicit_md = False
        current_has_body = False
        current_heading_level: int | None = None

        def flush() -> None:
            nonlocal current_parts, current_len, current_has_body, current_heading_level
            nonlocal current_module_root, current_is_explicit_md
            if not current_parts:
                return
            joined = "\n\n".join(current_parts).strip()
            if joined:
                raw_segments.append(
                    _RawSegment(
                        body=joined,
                        page=current_page,
                        section=current_section,
                        module_root=current_module_root,
                        is_explicit_md=current_is_explicit_md,
                    )
                )
                if len(raw_segments) > MAX_DOCUMENT_CHUNKS:
                    raise ExtractionError("Document exceeds the indexing chunk limit.")
            current_parts = []
            current_len = 0
            current_has_body = False
            current_heading_level = None
            current_module_root = None
            current_is_explicit_md = False

        for block in blocks:
            block_text = block.text
            page = block.page
            section = block.section
            is_heading = block.is_heading

            # Start a new chunk when crossing page boundaries, or when crossing a new heading after body content
            # (or at the same/higher level than the current heading).
            should_flush_for_heading = (
                is_heading
                and section != current_section
                and (
                    current_has_body
                    or (
                        current_heading_level is not None
                        and block.heading_level is not None
                        and block.heading_level <= current_heading_level
                    )
                )
            )
            if current_parts and (
                (page is not None and current_page is not None and page != current_page)
                or should_flush_for_heading
            ):
                flush()

            if not current_parts:
                current_page = page
                current_section = section
                current_module_root = block.module_root
                current_is_explicit_md = block.is_explicit_md
                current_heading_level = block.heading_level if is_heading else None
            elif is_heading and section:
                # Child heading immediately following a parent heading with no body in between:
                # keep them glued together and update the chunk's section to the refined path.
                current_section = section
                current_module_root = block.module_root
                current_is_explicit_md = block.is_explicit_md
                current_heading_level = block.heading_level

            body_limit = self._effective_body_limit(current_section, document_label)

            if len(block_text) > body_limit:
                if current_parts:
                    flush()
                current_page = page
                current_section = section
                current_module_root = block.module_root
                current_is_explicit_md = block.is_explicit_md
                current_heading_level = block.heading_level if is_heading else None
                piece_limit = self._effective_body_limit(section, document_label)
                for piece in self._split_oversized_block(block_text, max_size=piece_limit):
                    raw_segments.append(
                        _RawSegment(
                            body=piece,
                            page=page,
                            section=section,
                            module_root=block.module_root,
                            is_explicit_md=block.is_explicit_md,
                        )
                    )
                    if len(raw_segments) > MAX_DOCUMENT_CHUNKS:
                        raise ExtractionError("Document exceeds the indexing chunk limit.")
                continue

            separator_len = 2 if current_parts else 0
            if current_parts and current_len + separator_len + len(block_text) > body_limit:
                prev_tail = self._overlap_tail("\n\n".join(current_parts))
                flush()
                current_page = page
                current_section = section
                current_module_root = block.module_root
                current_is_explicit_md = block.is_explicit_md
                current_heading_level = block.heading_level if is_heading else None
                next_limit = self._effective_body_limit(current_section, document_label)
                if prev_tail and len(prev_tail) + 2 + len(block_text) <= next_limit:
                    current_parts = [prev_tail, block_text]
                    current_len = len(prev_tail) + 2 + len(block_text)
                else:
                    current_parts = [block_text]
                    current_len = len(block_text)
                current_has_body = not is_heading
            else:
                current_parts.append(block_text)
                current_len += separator_len + len(block_text)
                if not is_heading:
                    current_has_body = True

        flush()

        merged_segments = self._merge_micro_segments(raw_segments, document_label=document_label)
        multi_chunk = len(merged_segments) > 1
        return [
            _TextSegment(
                content=_apply_section_context(
                    seg.body,
                    seg.section,
                    document_label=document_label,
                    include_doc_without_section=multi_chunk,
                ),
                page=seg.page,
                section=seg.section,
            )
            for seg in merged_segments
        ]

    def _extract_blocks(self, text: str) -> list[_StructuredBlock]:
        """Parses `[page N]` markers and hierarchical headings into structured blocks."""
        blocks: list[_StructuredBlock] = []
        active_page: int | None = None
        heading_stack: list[tuple[int, str, bool]] = []
        active_section: str | None = None
        active_module_root: str | None = None
        paragraph_lines: list[str] = []
        in_code_fence = False

        def flush_paragraph() -> None:
            nonlocal paragraph_lines
            if not paragraph_lines:
                return
            joined = "\n".join(paragraph_lines).strip()
            if joined:
                blocks.append(
                    _StructuredBlock(
                        text=joined,
                        page=active_page,
                        section=active_section,
                        is_heading=False,
                        module_root=active_module_root,
                    )
                )
            paragraph_lines = []

        for raw_line in text.split("\n"):
            stripped = raw_line.strip()

            if stripped.startswith(("```", "~~~")):
                in_code_fence = not in_code_fence
                paragraph_lines.append(raw_line)
                continue

            if not stripped:
                if in_code_fence:
                    paragraph_lines.append(raw_line)
                else:
                    flush_paragraph()
                continue

            if not in_code_fence:
                page_match = PAGE_MARKER_RE.match(stripped)
                if page_match:
                    flush_paragraph()
                    active_page = int(page_match.group(1))
                    continue

                # Drop pure numeric Markdown heading artifacts (e.g. "# 0") without ever dropping lines with codes.
                md_probe = HEADING_RE.match(stripped)
                if md_probe and not ALPHA_WORD_RE.search(_clean_heading_title(md_probe.group(2))):
                    flush_paragraph()
                    continue

                detected = _detect_heading(stripped)
                if detected is not None:
                    flush_paragraph()
                    level, title, is_major, is_explicit_md = detected
                    # Major module titles (e.g. ALL-CAPS "5 FINANCIACIÓN ALTERNATIVA...") take precedence over
                    # numbered Markdown "## 1. ..." subtopics so subtopics always nest as children of the module.
                    has_major_parent_at_l2 = any(lvl == 2 and maj for lvl, _, maj in heading_stack)
                    if level == 2 and not is_major and has_major_parent_at_l2 and NUMBERED_SUBTOPIC_RE.match(title):
                        level = 3

                    while heading_stack and heading_stack[-1][0] >= level:
                        heading_stack.pop()
                    heading_stack.append((level, title, is_major))
                    active_section = _format_section_path(heading_stack)
                    active_module_root = _current_module_root(heading_stack)
                    heading_text = (
                        f"{'#' * len(md_probe.group(1))} {title}"
                        if md_probe
                        else (title if RESIDUAL_HTML_TAG_RE.search(stripped) else stripped)
                    )
                    blocks.append(
                        _StructuredBlock(
                            text=heading_text,
                            page=active_page,
                            section=active_section,
                            is_heading=True,
                            heading_level=level,
                            module_root=active_module_root,
                            is_explicit_md=is_explicit_md,
                        )
                    )
                    continue

            paragraph_lines.append(raw_line)

        flush_paragraph()
        return blocks

    def _overlap_tail(self, text: str) -> str:
        if self._chunk_overlap <= 0 or not text:
            return ""
        tail = text[-self._chunk_overlap :].strip()
        if not tail:
            return ""
        space_idx = tail.find(" ")
        if 0 < space_idx < len(tail) - 1 and len(text) > self._chunk_overlap:
            return tail[space_idx + 1 :].strip()
        return tail

    def _split_oversized_block(self, block: str, max_size: int | None = None) -> list[str]:
        limit = max_size if max_size is not None else self._chunk_size

        # Preserve line integrity for multi-line blocks (e.g. numbered lists, bullet lists, tables)
        # so items like "4. Control de riesgos" are never split right after "4.".
        lines = [line.strip() for line in block.split("\n") if line.strip()]
        if len(lines) > 1 and all(len(line) <= limit for line in lines):
            pieces: list[str] = []
            buf: list[str] = []
            buf_len = 0
            for line in lines:
                sep = 1 if buf else 0
                if buf and buf_len + sep + len(line) > limit:
                    pieces.append("\n".join(buf).strip())
                    buf = [line]
                    buf_len = len(line)
                else:
                    buf.append(line)
                    buf_len += sep + len(line)
            if buf:
                pieces.append("\n".join(buf).strip())
            return pieces

        sentences = [s.strip() for s in SENTENCE_BOUNDARY_RE.split(block) if s.strip()]
        if len(sentences) > 1 and all(len(s) <= limit for s in sentences):
            pieces: list[str] = []
            buf: list[str] = []
            buf_len = 0
            for sentence in sentences:
                sep = 1 if buf else 0
                if buf and buf_len + sep + len(sentence) > limit:
                    joined = " ".join(buf).strip()
                    pieces.append(joined)
                    tail = self._overlap_tail(joined)
                    if tail and len(tail) + 1 + len(sentence) <= limit:
                        buf = [tail, sentence]
                        buf_len = len(tail) + 1 + len(sentence)
                    else:
                        buf = [sentence]
                        buf_len = len(sentence)
                else:
                    buf.append(sentence)
                    buf_len += sep + len(sentence)
            if buf:
                pieces.append(" ".join(buf).strip())
            return pieces

        # Fallback to character window for continuous text without sentence boundaries.
        pieces = []
        start = 0
        while start < len(block):
            end = min(start + limit, len(block))
            piece = block[start:end].strip()
            if piece:
                pieces.append(piece)
                if len(pieces) > MAX_DOCUMENT_CHUNKS:
                    raise ExtractionError("Document exceeds the indexing chunk limit.")
            if end == len(block):
                break
            start = max(end - self._chunk_overlap, start + 1)
        return pieces
