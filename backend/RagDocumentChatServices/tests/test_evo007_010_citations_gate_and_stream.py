"""Tests for EVO-007 (page/section citations, insufficient-evidence gate) and EVO-010 (real SSE stream)."""

from __future__ import annotations

from collections.abc import Iterator

from app.application.chat.use_cases.ask_document_chat import INSUFFICIENT_EVIDENCE_ANSWER, AskDocumentChat
from app.domain.embeddings import SearchResult


class _FakeSearch:
    def __init__(self, results: list[SearchResult]) -> None:
        self._results = results

    def execute(self, _question: str, document_ids=None):
        return list(self._results)

    def get_document_context(self, document_ids, limit_per_document=16):
        return list(self._results)


class _SpyLLM:
    def __init__(self, deltas: list[str]) -> None:
        self._deltas = deltas
        self.called = False

    def answer_with_context(self, question, context, history=None, mode="qa") -> str:
        self.called = True
        return "".join(self._deltas)

    def stream_answer_with_context(self, question, context, history=None, mode="qa") -> Iterator[str]:
        self.called = True
        yield from self._deltas


def test_insufficient_evidence_gate_skips_llm_when_no_chunks_found() -> None:
    llm = _SpyLLM(["No deberia llamarse"])
    uc = AskDocumentChat(_FakeSearch([]), llm)  # type: ignore[arg-type]

    answer = uc.execute("Cual es el monto?")
    assert answer.provider_status == "insufficient_evidence"
    assert answer.answer == INSUFFICIENT_EVIDENCE_ANSWER
    assert answer.sources == []
    assert llm.called is False


def test_citations_preserve_page_section_chunk_index_and_rrf_score() -> None:
    chunk = SearchResult(
        document_id="doc-1",
        chunk_id="chk-1",
        chunk_index=3,
        content="[page 7]\nEl plazo de renovacion es de 30 dias.",
        score=0.92,
        filename="contrato.pdf",
        metadata={"section": "Clausula 4", "rrf_score": 0.032787},
    )
    llm = _SpyLLM(["El plazo es de ", "30 dias [Fuente 1]."])
    uc = AskDocumentChat(_FakeSearch([chunk]), llm)  # type: ignore[arg-type]

    ans = uc.execute("Cual es el plazo?")
    assert len(ans.sources) == 1
    src = ans.sources[0]
    assert src.page == 7
    assert src.section == "Clausula 4"
    assert src.chunk_index == 3
    assert src.rrf_score == 0.032787

    events = list(uc.execute_stream("Cual es el plazo?"))
    assert events[0][0] == "meta"
    deltas = [data for name, data in events if name == "delta"]
    assert deltas == ["El plazo es de ", "30 dias [Fuente 1]."]
    assert events[-1] == ("done", "El plazo es de 30 dias [Fuente 1].")


def test_similarity_threshold_allows_real_coverage_using_cosine_not_rrf() -> None:
    covered_chunk = SearchResult(
        document_id="doc-1",
        chunk_id="chk-covered",
        chunk_index=1,
        content="El plazo máximo de entrega para compras estándar es de 10 días hábiles.",
        score=0.82,
        filename="manual_compras.pdf",
        metadata={"page": 4, "section": "Plazos", "rrf_score": 0.032787, "retrieval_channel": "hybrid", "vector_score": 0.82},
    )
    low_noise_chunk = SearchResult(
        document_id="doc-2",
        chunk_id="chk-noise",
        chunk_index=0,
        content="Anexo de cafetería institucional.",
        score=0.14,
        filename="anexo.txt",
        metadata={"rrf_score": 0.016129, "retrieval_channel": "vector", "vector_score": 0.14},
    )
    llm = _SpyLLM(["El plazo máximo es de 10 días hábiles [Fuente 1]."])
    uc = AskDocumentChat(_FakeSearch([covered_chunk, low_noise_chunk]), llm, min_similarity_score=0.35)  # type: ignore[arg-type]

    ans = uc.execute("¿Cuál es el plazo de entrega para compras estándar?")
    assert ans.provider_status == "ok"
    assert llm.called is True
    assert len(ans.sources) == 1
    assert ans.sources[0].chunk_id == "chk-covered"


def test_similarity_threshold_rejects_out_of_topic_and_suggests_supervision() -> None:
    unrelated_chunk = SearchResult(
        document_id="doc-1",
        chunk_id="chk-unrelated",
        chunk_index=0,
        content="Procedimiento interno de archivo y custodia documental.",
        score=0.18,
        filename="archivo_interno.docx",
        metadata={"rrf_score": 0.016393, "retrieval_channel": "vector", "vector_score": 0.18},
    )
    llm = _SpyLLM(["No deberia responder"])
    uc = AskDocumentChat(_FakeSearch([unrelated_chunk]), llm, min_similarity_score=0.35)  # type: ignore[arg-type]

    ans = uc.execute("¿Cuál es la temperatura de fusión del titanio en Marte?")
    assert ans.provider_status == "insufficient_evidence"
    assert ans.sources == []
    assert llm.called is False
    assert "no está cubierto" in ans.answer.lower()
    assert "supervisión" in ans.answer.lower()

    stream_events = list(uc.execute_stream("¿Cuál es la temperatura de fusión del titanio en Marte?"))
    assert stream_events[0] == ("meta", {"provider_status": "insufficient_evidence", "sources": []})
    assert stream_events[-1] == ("done", INSUFFICIENT_EVIDENCE_ANSWER)
    assert llm.called is False


def test_hybrid_fts_exact_match_preserved_while_weak_noise_rejected() -> None:
    exact_code_fts = SearchResult(
        document_id="doc-3",
        chunk_id="chk-fts-exact",
        chunk_index=2,
        content="Resolución ACTA-2026-014 aprobada por comité técnico.",
        score=0.28,
        filename="actas.txt",
        metadata={"retrieval_channel": "fts", "vector_score": 0.28, "fts_rank": 0.12},
    )
    weak_fts = SearchResult(
        document_id="doc-4",
        chunk_id="chk-fts-weak",
        chunk_index=0,
        content="Mención marginal sin relación.",
        score=0.08,
        filename="varios.txt",
        metadata={"retrieval_channel": "fts", "vector_score": 0.08, "fts_rank": 0.02},
    )
    llm = _SpyLLM(["Según ACTA-2026-014 [Fuente 1]."])
    uc = AskDocumentChat(_FakeSearch([exact_code_fts, weak_fts]), llm, min_similarity_score=0.35)  # type: ignore[arg-type]

    ans = uc.execute("ACTA-2026-014")
    assert ans.provider_status == "ok"
    assert [s.chunk_id for s in ans.sources] == ["chk-fts-exact"]


def test_summary_mode_bypasses_similarity_threshold_for_selected_documents() -> None:
    chunk = SearchResult(
        document_id="doc-1",
        chunk_id="chk-summary",
        chunk_index=0,
        content="Contenido íntegro del manual seleccionado.",
        score=0.20,
        filename="manual.docx",
    )
    llm = _SpyLLM(["Resumen del manual [Fuente 1]."])
    uc = AskDocumentChat(_FakeSearch([chunk]), llm, min_similarity_score=0.75)  # type: ignore[arg-type]

    ans = uc.execute("Resume el documento", document_ids=["doc-1"])
    assert ans.provider_status == "ok"
    assert llm.called is True
    assert len(ans.sources) == 1


def test_strict_system_prompt_requires_citations_and_supervision_escalation() -> None:
    from app.infrastructure.ai.llm_provider_groq import GroqLLMProvider

    provider = GroqLLMProvider("synthetic-key", "fixture-model", 200, 0.3, 10)
    prompt = provider._system_prompt("qa").lower()
    assert "[fuente n]" in prompt
    assert "no está cubierto" in prompt
    assert "supervisión" in prompt
    assert "nunca inventes" in prompt

