import type { MaybeClient } from "@/shared/api/types.ts";
import { requireClient } from "@/shared/api/types.ts";
interface SourceDto {
  document_id?: string;
  chunk_id?: string;
  content?: string;
  score?: number;
  filename?: string | null;
  page?: number | null;
  section?: string | null;
  chunk_index?: number | null;
  rrf_score?: number | null;
}
export interface LifecycleWarning {
  documentId: string;
  filename: string;
  lifecycleStatus: string;
  versionNumber?: number;
  activeDocumentId?: string | null;
  activeFilename?: string | null;
  activeVersionNumber?: number | null;
  message?: string;
}

interface LifecycleWarningDto {
  document_id?: string;
  filename?: string;
  lifecycle_status?: string;
  version_number?: number;
  active_document_id?: string | null;
  active_filename?: string | null;
  active_version_number?: number | null;
  message?: string;
}

interface ChatAskResponseDto {
  answer?: string;
  sources?: SourceDto[];
  provider_status?: string;
  lifecycle_warnings?: LifecycleWarningDto[];
}
export function normalizeSource(source: SourceDto = {}) {
  const page =
    typeof source.page === "number" &&
    Number.isInteger(source.page) &&
    source.page >= 1
      ? source.page
      : null;
  const section =
    typeof source.section === "string" && source.section.trim()
      ? source.section.trim()
      : null;
  const chunkIndex =
    typeof source.chunk_index === "number" &&
    Number.isInteger(source.chunk_index) &&
    source.chunk_index >= 0
      ? source.chunk_index
      : null;
  const rrfScore =
    typeof source.rrf_score === "number" && Number.isFinite(source.rrf_score)
      ? source.rrf_score
      : null;

  return {
    documentId: source.document_id || "",
    chunkId: source.chunk_id,
    content: source.content || "",
    score: Number(source.score || 0),
    filename: source.filename || null,
    page,
    section,
    chunkIndex,
    rrfScore,
  };
}

function normalizeLifecycleWarning(
  warning: LifecycleWarningDto = {},
): LifecycleWarning {
  return {
    documentId: warning.document_id || "",
    filename: warning.filename || "Documento",
    lifecycleStatus: warning.lifecycle_status || "SUPERSEDED",
    versionNumber:
      typeof warning.version_number === "number"
        ? warning.version_number
        : undefined,
    activeDocumentId: warning.active_document_id || null,
    activeFilename: warning.active_filename || null,
    activeVersionNumber:
      typeof warning.active_version_number === "number"
        ? warning.active_version_number
        : null,
    message: warning.message,
  };
}

function normalizeChatAskResponse(payload: ChatAskResponseDto = {}) {
  return {
    answer: payload.answer || "",
    sources: Array.isArray(payload.sources)
      ? payload.sources.map(normalizeSource)
      : [],
    providerStatus: payload.provider_status || "ok",
    lifecycleWarnings: Array.isArray(payload.lifecycle_warnings)
      ? payload.lifecycle_warnings.map(normalizeLifecycleWarning)
      : [],
  };
}

export function askExistingDocuments(
  apiClient: MaybeClient,
  {
    question,
    sessionId,
    documentIds = [],
    signal,
  }: {
    question: string;
    sessionId: string;
    documentIds?: string[];
    signal?: AbortSignal;
  },
) {
  return requireClient(apiClient)<
    Parameters<typeof normalizeChatAskResponse>[0]
  >("/api/v1/chat/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    ...(signal ? { signal } : {}),
    body: JSON.stringify({
      question,
      session_id: sessionId,
      document_ids: documentIds,
    }),
  }).then(normalizeChatAskResponse);
}
