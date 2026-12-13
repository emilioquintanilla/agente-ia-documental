import json

import httpx
import pytest
from openai import OpenAI

from app.application.chat.use_cases.ask_document_chat import ASSISTANT_ERROR_ANSWER, AskDocumentChat
from app.domain.chat import ChatMessage, MessageRole
from app.domain.embeddings import SearchResult
from app.infrastructure.ai import llm_provider_groq
from app.infrastructure.ai.llm_provider_groq import GroqLLMProvider
from app.shared.errors import ExternalServiceError


CONTEXT = [SearchResult("synthetic-document", "chunk-1", 0, "El contrato de prueba dura 97 días.", 1.0, "fixture.txt")]


def completion(choices):
    return {"id": "fixture", "object": "chat.completion", "created": 0, "model": "fixture-model", "choices": choices}


@pytest.fixture
def provider_factory(monkeypatch):
    def build(respond):
        requests = []

        def handle(request):
            requests.append(request)
            return respond(request)

        transport = httpx.MockTransport(handle)

        def client(**kwargs):
            return OpenAI(**kwargs, http_client=httpx.Client(transport=transport, timeout=kwargs["timeout"]))

        monkeypatch.setattr(llm_provider_groq, "OpenAI", client)
        return GroqLLMProvider("synthetic-test-key", "fixture-model", 80, 0.3, 4), requests

    return build


def test_sends_expected_payload_and_returns_answer(provider_factory):
    provider, requests = provider_factory(lambda _: httpx.Response(200, json=completion([{
        "index": 0, "finish_reason": "stop",
        "message": {"role": "assistant", "content": "El plazo es de 97 días."},
    }])))
    answer = provider.answer_with_context(
        "¿Cuánto dura?", CONTEXT, [ChatMessage(MessageRole.USER, "Pregunta anterior")], mode="summary",
    )
    assert answer == "El plazo es de 97 días."
    request, = requests
    assert str(request.url) == "https://api.groq.com/openai/v1/chat/completions"
    assert request.headers["authorization"] == "Bearer synthetic-test-key"
    assert request.extensions["timeout"]["read"] == 4
    payload = json.loads(request.content)
    assert payload["model"] == "fixture-model"
    assert payload["max_completion_tokens"] == 80
    assert payload["temperature"] == 0.3
    assert "resumen" in payload["messages"][0]["content"]
    assert "Pregunta anterior" in payload["messages"][1]["content"]
    assert "97 días" in payload["messages"][1]["content"]
    assert "¿Cuánto dura?" in payload["messages"][1]["content"]


@pytest.mark.parametrize("choices", [
    [],
    [{"index": 0, "message": {"role": "assistant", "content": None}}],
    [{"index": 0, "message": {"role": "assistant", "content": "  "}}],
])
def test_empty_responses_are_external_errors(provider_factory, choices):
    provider, requests = provider_factory(lambda _: httpx.Response(200, json=completion(choices)))
    with pytest.raises(ExternalServiceError, match="respuesta vacía"):
        provider.answer_with_context("Question", CONTEXT)
    assert len(requests) == 1


@pytest.mark.parametrize(("status", "message"), [(401, "clave"), (429, "generar"), (503, "generar")])
def test_http_errors_are_sanitized_and_not_retried(provider_factory, status, message):
    provider, requests = provider_factory(lambda _: httpx.Response(status, json={"error": {"message": "private detail"}}))
    with pytest.raises(ExternalServiceError, match=message) as error:
        provider.answer_with_context("Question", CONTEXT)
    assert "private detail" not in str(error.value)
    assert len(requests) == 1


def test_timeout_is_not_retried(provider_factory):
    def respond(request):
        raise httpx.ReadTimeout("Synthetic timeout", request=request)

    provider, requests = provider_factory(respond)
    with pytest.raises(ExternalServiceError, match="tiempo configurado"):
        provider.answer_with_context("Question", CONTEXT)
    assert len(requests) == 1


def test_missing_key_does_not_create_client(monkeypatch):
    def unexpected_client(**_):
        pytest.fail("Unexpected HTTP client")

    monkeypatch.setattr(llm_provider_groq, "OpenAI", unexpected_client)
    with pytest.raises(ExternalServiceError, match="GROQ_API_KEY"):
        GroqLLMProvider(" ", "fixture-model", 80, 0.3, 4).answer_with_context("Question", CONTEXT)


def test_provider_failure_returns_chat_fallback(provider_factory):
    provider, requests = provider_factory(lambda _: httpx.Response(200, json=completion([])))

    class SyntheticSearch:
        def execute(self, question, document_ids):
            return CONTEXT

    answer = AskDocumentChat(SyntheticSearch(), provider).execute("¿Cuánto dura?")
    assert answer.answer == ASSISTANT_ERROR_ANSWER
    assert answer.sources == []
    assert len(requests) == 1


def test_comparative_and_evaluation_modes_apply_safe_3800_token_floor_and_catalog_stays_separate(provider_factory):
    provider, requests = provider_factory(lambda _: httpx.Response(200, json=completion([{
        "index": 0, "finish_reason": "stop",
        "message": {"role": "assistant", "content": "Tabla consolidada [Fuente 1]."},
    }])))
    # Provider fixture has max_tokens=80; comparative and evaluation modes must lift max_completion_tokens to 3800.
    provider.answer_with_context("Compara ambos documentos en una matriz", CONTEXT, mode="comparative")
    comp_payload = json.loads(requests[0].content)
    assert comp_payload["max_completion_tokens"] == 3800
    comp_sys = comp_payload["messages"][0]["content"]
    assert "COMIENZA DIRECTAMENTE con UNA sola tabla comparativa completa" in comp_sys
    assert "matrices o cuadros resumen" in comp_sys
    assert "No especificado" in comp_sys
    assert "coloca [Fuente N] una sola vez" in comp_sys

    provider.answer_with_context("¿Cuál opción cumple los tres requisitos?", CONTEXT, mode="evaluation")
    eval_payload = json.loads(requests[1].content)
    assert eval_payload["max_completion_tokens"] == 3800
    assert "evalúa cada documento candidato" in eval_payload["messages"][0]["content"]

    # Catalog mode renders <document_catalog> separately from numbered <document_context>.
    provider.answer_with_context(
        "¿Qué documentos hay?",
        CONTEXT,
        mode="catalog",
        catalog_documents=["Documento_A.md", "Manual_B.md"],
    )
    cat_payload = json.loads(requests[2].content)
    user_msg = cat_payload["messages"][1]["content"]
    assert "<document_catalog>" in user_msg
    assert "- Documento_A.md" in user_msg
    assert "- Manual_B.md" in user_msg
    assert user_msg.index("<document_catalog>") < user_msg.index("<document_context>")
    assert "[Fuente 2]" not in user_msg
    assert "lista numerada consecutiva real (1., 2., 3., 4.)" in comp_sys
    assert "subviñetas indentadas" in comp_sys
    assert "máximo de 4 a 6 columnas" in comp_sys
    assert "máximo 1 a 2 líneas cortas por celda" in comp_sys
    assert "PROHIBIDO volcar listas extensas" in comp_sys
    assert "sin inventar badges [Fuente N] inexistentes" in comp_sys


def test_document_profiles_block_respects_budget_and_separates_from_numbered_context(provider_factory):
    from app.domain.embeddings import DocumentProfileRecord
    from app.infrastructure.ai.llm_provider_groq import MAX_PROFILE_PROMPT_CHARS, MAX_PROFILE_PROMPT_DOCS

    provider, requests = provider_factory(lambda _: httpx.Response(200, json=completion([{
        "index": 0, "finish_reason": "stop",
        "message": {"role": "assistant", "content": "| Documento | Plazo |\n| --- | --- |\n| Doc 1 | 15 días [Fuente 1] |"},
    }])))
    profiles = [
        DocumentProfileRecord(
            document_id=f"doc-{idx}",
            filename=f"Documento_{idx}.md",
            profile={
                "schema_version": 1,
                "official_title": f"Manual Técnico {idx}",
                "document_type": "manual",
                "executive_summary": f"Resumen sintético del documento {idx} con especificaciones verificables. " * 4,
                "key_attributes": {
                    "Plazo": f"{10 + idx} días",
                    "Soporte": "24/7",
                    "Vigencia": "12 meses",
                },
                "main_sections": ["1. Alcance", "2. Requisitos", "3. Operación"],
            },
        )
        for idx in range(1, 15)
    ]

    provider.answer_with_context(
        "Compara los documentos en una tabla compacta",
        CONTEXT,
        mode="comparative",
        document_profiles=profiles,
    )
    payload = json.loads(requests[0].content)
    user_msg = payload["messages"][1]["content"]
    assert "<document_profiles>" in user_msg
    assert user_msg.index("<document_profiles>") < user_msg.index("<document_context>")
    # Never numbers profiles as [Fuente N] beyond existing <document_context> entries.
    assert "[Fuente 2]" not in user_msg
    # Strictly enforces bounded doc count and char cap even when 14 profiles are passed.
    profiles_section = user_msg.split("<document_profiles>", 1)[1].split("</document_profiles>", 1)[0]
    assert profiles_section.count("- Documento:") <= MAX_PROFILE_PROMPT_DOCS
    assert len(profiles_section) <= MAX_PROFILE_PROMPT_CHARS + 300
