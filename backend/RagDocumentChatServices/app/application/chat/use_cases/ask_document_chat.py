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
    "No se pudo consultar el documento. Revisa la configuración de Groq y la disponibilidad "
    "del modelo de embeddings local, y vuelve a intentarlo."
)

MIN_LEXICAL_FTS_RANK = 0.05
MIN_LEXICAL_COSINE_FLOOR = 0.20

DEFAULT_SEED_LIMIT = 5
MAX_MULTIDOC_SEEDS = 8
MAX_EXPANDED_CONTEXT_CHUNKS = 12
MAX_EXPANDED_CONTEXT_CHARS = 14_400
MAX_NEIGHBOR_SEEDS = 3
GLOBAL_DIVERSITY_SCORE_GAP = 0.15

COMPARE_KEYWORDS = (
    "compara",
    "comparar",
    "comparacion",
    "diferencia",
    "diferencias",
    "contrasta",
    "contrastar",
    "versus",
    " vs ",
    "ambos documentos",
    "entre los documentos",
)
_MAJOR_MODULE_RE = re.compile(
    r"^(?:m[oó]dulo|cap[ií]tulo|unidad|bloque|parte)\b",
    re.IGNORECASE,
)
_NUMBERED_SUBSECTION_RE = re.compile(r"^\d+(?:\.\d+)*[.)]?\s+")


def _cosine_of(result) -> float:
    meta = result.metadata or {}
    raw_vector_score = meta.get("vector_score")
    if isinstance(raw_vector_score, (int, float)):
        return float(raw_vector_score)
    return float(result.score)


def _section_parts(section: str | None) -> list[str]:
    if not isinstance(section, str) or not section.strip():
        return []
    return [part.strip() for part in section.split(" > ") if part.strip()]


def _looks_like_major_all_caps(segment: str) -> bool:
    letters = [ch for ch in segment if ch.isalpha()]
    return len(letters) >= 10 and (sum(1 for ch in letters if ch.isupper()) / len(letters)) >= 0.85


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
        seed_leaf = seed_parts[1]
        neighbor_leaf = neighbor_parts[1]
        if (
            _NUMBERED_SUBSECTION_RE.match(seed_leaf)
            and _NUMBERED_SUBSECTION_RE.match(neighbor_leaf)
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

        unique_selected = list(dict.fromkeys(doc_id for doc_id in (document_ids or []) if doc_id))
        grouped: dict[str, list] = {}
        for item in relevant_results:
            grouped.setdefault(item.document_id, []).append(item)

        # Preserve internal relevance ordering inside each document group, and rank documents by best cosine score.
        ordered_doc_ids = sorted(
            grouped.keys(),
            key=lambda doc_id: max(_cosine_of(hit) for hit in grouped[doc_id]),
            reverse=True,
        )

        raw_limit = getattr(self._search_similar_chunks, "_limit", None)
        seed_limit = (
            min(raw_limit, MAX_CONTEXT_CHUNKS)
            if isinstance(raw_limit, int) and raw_limit > 0
            else MAX_CONTEXT_CHUNKS
        )

        if len(ordered_doc_ids) <= 1:
            return relevant_results[:seed_limit]

        is_comparison = self._is_comparison_request(question)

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

        # Global scope ("Todos los documentos"): prevent a single long document from taking all slots when
        # other documents also have competitive relevant hits (or when the user asks to compare).
        best_global_score = max(_cosine_of(hit) for hit in grouped[ordered_doc_ids[0]])
        competitive_docs = [
            doc_id
            for doc_id in ordered_doc_ids
            if is_comparison or max(_cosine_of(hit) for hit in grouped[doc_id]) >= best_global_score - GLOBAL_DIVERSITY_SCORE_GAP
        ]
        if len(competitive_docs) <= 1:
            return relevant_results[:seed_limit]

        base = min(seed_limit, DEFAULT_SEED_LIMIT)
        target = max(6, base) if is_comparison else base
        max_per_doc = 3 if not is_comparison else max(2, target // len(competitive_docs) + 1)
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
        for item in relevant_results:
            if len(balanced) >= target:
                break
            if item.chunk_id not in seen_ids:
                seen_ids.add(item.chunk_id)
                balanced.append(item)
        return balanced

    def _expand_neighbor_chunks(self, seeds: list) -> list:
        """Expands contiguous chunks (same section or child subsections) within Groq token budget without duplicates."""
        if not seeds:
            return []

        fetcher = getattr(self._search_similar_chunks, "get_adjacent_chunks", None)
        if not callable(fetcher):
            return seeds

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

        for seed in seeds:
            try_add(seed)

        # Choose top seeds to expand: top hit of each distinct document first, up to MAX_NEIGHBOR_SEEDS.
        expansion_seeds: list = []
        seen_seed_docs: set[str] = set()
        for seed in seeds:
            if seed.document_id not in seen_seed_docs:
                seen_seed_docs.add(seed.document_id)
                expansion_seeds.append(seed)
                if len(expansion_seeds) >= MAX_NEIGHBOR_SEEDS:
                    break
        if len(expansion_seeds) == 1 and len(seeds) > 1:
            second = seeds[1]
            if _cosine_of(second) >= max(self._min_similarity_score, 0.50):
                expansion_seeds.append(second)

        for rank, seed in enumerate(expansion_seeds):
            if len(final_items) >= max_chunks or total_chars >= MAX_EXPANDED_CONTEXT_CHARS:
                break
            max_forward = 3 if rank == 0 else 2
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

            # Contiguous forward chunks (+1, +2, and +3 for top seed while staying in module/child subsections).
            for step in range(1, max_forward + 1):
                nxt = by_index.get(seed.chunk_index + step)
                if nxt is None:
                    # Already present as a seed? Keep walking past it so +2 can still attach!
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

    def _prepare_context(self, question: str, document_ids: list[str] | None, mode: str) -> list:
        results = self._get_context(question, document_ids=document_ids, mode=mode)
        results = self._filter_relevant_results(results, mode=mode)
        if mode != "summary" and results:
            seeds = self._balance_results_by_document(results, document_ids=document_ids, question=question)
            results = self._expand_neighbor_chunks(seeds)
        return [
            replace(result, content=result.content[:MAX_CONTEXT_CHUNK_LENGTH])
            for result in results[:MAX_CONTEXT_CHUNKS]
        ]

    def execute(
        self,
        question: str,
        session_id: str | None = None,
        document_ids: list[str] | None = None,
    ) -> ChatAnswer:
        history = []
        if session_id and self._chat_history_repository:
            history = self._chat_history_repository.get_user_history(session_id, limit=MAX_HISTORY_MESSAGES)

        try:
            mode = "summary" if self._is_summary_request(question) and document_ids else "qa"
            results = self._prepare_context(question, document_ids=document_ids, mode=mode)
            if not results:
                answer = INSUFFICIENT_EVIDENCE_ANSWER
                if session_id and self._chat_history_repository:
                    self._chat_history_repository.save_turn(session_id, question, answer, [])
                return ChatAnswer(answer=answer, sources=[], provider_status="insufficient_evidence")

            answer = self._llm_provider.answer_with_context(
                question,
                results,
                history=history,
                mode=mode,
            )
        except ExternalServiceError as exc:
            return ChatAnswer(
                answer=ASSISTANT_ERROR_ANSWER,
                sources=[],
                provider_status=exc.provider_status,
            )

        sources = [self._extract_source(result) for result in results]

        if session_id and self._chat_history_repository:
            self._chat_history_repository.save_turn(session_id, question, answer, sources)

        return ChatAnswer(answer=answer, sources=sources)

    def execute_stream(
        self,
        question: str,
        session_id: str | None = None,
        document_ids: list[str] | None = None,
    ) -> Iterator[tuple[str, object]]:
        """Yields real-time SSE tuples: ('meta', {'provider_status', 'sources'}), ('delta', text), ('done', full_text)."""
        history = []
        if session_id and self._chat_history_repository:
            history = self._chat_history_repository.get_user_history(session_id, limit=MAX_HISTORY_MESSAGES)

        try:
            mode = "summary" if self._is_summary_request(question) and document_ids else "qa"
            results = self._prepare_context(question, document_ids=document_ids, mode=mode)
        except ExternalServiceError as exc:
            yield ("meta", {"provider_status": exc.provider_status, "sources": []})
            yield ("delta", ASSISTANT_ERROR_ANSWER)
            yield ("done", ASSISTANT_ERROR_ANSWER)
            return

        if not results:
            yield ("meta", {"provider_status": "insufficient_evidence", "sources": []})
            yield ("delta", INSUFFICIENT_EVIDENCE_ANSWER)
            if session_id and self._chat_history_repository:
                self._chat_history_repository.save_turn(session_id, question, INSUFFICIENT_EVIDENCE_ANSWER, [])
            yield ("done", INSUFFICIENT_EVIDENCE_ANSWER)
            return

        sources = [self._extract_source(result) for result in results]
        yield ("meta", {"provider_status": "ok", "sources": sources})

        chunks_emitted: list[str] = []
        stream_fn = getattr(self._llm_provider, "stream_answer_with_context", None)
        try:
            if callable(stream_fn):
                for delta in stream_fn(question, results, history=history, mode=mode):
                    if delta:
                        chunks_emitted.append(delta)
                        yield ("delta", delta)
            else:
                full = self._llm_provider.answer_with_context(question, results, history=history, mode=mode)
                chunks_emitted.append(full)
                yield ("delta", full)
        except ExternalServiceError:
            if not chunks_emitted:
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
        normalized = unicodedata.normalize("NFKD", question.lower()).encode("ascii", "ignore").decode("ascii")
        return any(keyword in normalized for keyword in SUMMARY_KEYWORDS)

    def _is_comparison_request(self, question: str) -> bool:
        normalized = unicodedata.normalize("NFKD", question.lower()).encode("ascii", "ignore").decode("ascii")
        return any(keyword in normalized for keyword in COMPARE_KEYWORDS)
