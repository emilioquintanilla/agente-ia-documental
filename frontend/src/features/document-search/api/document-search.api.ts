import type { SearchFilters } from "@/entities/document/model/types.ts";
import type { MaybeClient } from "@/shared/api/types.ts";
import { requireClient } from "@/shared/api/types.ts";
interface DocumentDto {
  document_id?: string;
  filename?: string;
  mime_type?: string;
  status?: string;
  chunk_count?: number;
  created_at?: string;
  updated_at?: string;
  processed_at?: string;
  snippet?: string;
  lifecycle_status?: string;
  version_group_id?: string | null;
  version_number?: number;
  supersedes_document_id?: string | null;
  version_note?: string | null;
}
interface SearchResponseDto {
  items?: DocumentDto[];
  total?: number;
  limit?: number;
  offset?: number;
}
interface ChatSelectionDto {
  session_id?: string;
  documents?: DocumentDto[];
  suggested_prompt?: string;
}
function normalizeDocument(document: DocumentDto = {}) {
  return {
    documentId: document.document_id || "",
    filename: document.filename || "documento",
    mimeType: document.mime_type || "",
    status: document.status || "UNKNOWN",
    chunkCount: Number(document.chunk_count || 0),
    createdAt: document.created_at || "",
    updatedAt: document.updated_at || "",
    processedAt: document.processed_at || null,
    snippet: document.snippet || "",
    lifecycleStatus: document.lifecycle_status || "ACTIVE",
    versionGroupId: document.version_group_id || document.document_id || "",
    versionNumber: Number(document.version_number || 1),
    supersedesDocumentId: document.supersedes_document_id || null,
    versionNote: document.version_note || null,
  };
}

function normalizeSearchResponse(payload: SearchResponseDto = {}) {
  return {
    items: Array.isArray(payload.items)
      ? payload.items.map(normalizeDocument)
      : [],
    total: Number(payload.total || 0),
    limit: Number(payload.limit || 20),
    offset: Number(payload.offset || 0),
  };
}

function normalizeChatSelection(payload: ChatSelectionDto = {}) {
  return {
    sessionId: payload.session_id || null,
    documents: Array.isArray(payload.documents)
      ? payload.documents.map(normalizeDocument)
      : [],
    suggestedPrompt: payload.suggested_prompt || "",
  };
}

export function searchDocuments(
  apiClient: MaybeClient,
  filters: SearchFilters = {},
) {
  const params = new URLSearchParams();
  if (filters.query) params.set("q", filters.query);
  if (filters.status) params.set("status", filters.status);
  if (filters.lifecycleStatus && filters.lifecycleStatus !== "ALL") {
    params.set("lifecycle_status", filters.lifecycleStatus);
  }
  if (filters.mimeType) params.set("mime_type", filters.mimeType);
  if (filters.source) params.set("source", filters.source);
  params.set("limit", String(filters.limit || 20));
  params.set("offset", String(filters.offset || 0));
  params.set("sort", filters.sort || "created_desc");

  return requireClient(apiClient)<
    Parameters<typeof normalizeSearchResponse>[0]
  >(`/api/v1/documents/search?${params.toString()}`, {
    method: "GET",
  }).then(normalizeSearchResponse);
}

export function buildChatSelection(
  apiClient: MaybeClient,
  {
    documentIds,
    sessionId,
  }: { documentIds: string[]; sessionId?: string | null },
) {
  return requireClient(apiClient)<Parameters<typeof normalizeChatSelection>[0]>(
    "/api/v1/documents/chat-selection",
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        document_ids: documentIds,
        session_id: sessionId,
      }),
    },
  ).then(normalizeChatSelection);
}
