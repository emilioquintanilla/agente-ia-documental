import { createDocumentMetadata } from "@/entities/document/model/document-metadata.factory.ts";
import type { MaybeClient } from "@/shared/api/types.ts";
import { requireClient } from "@/shared/api/types.ts";
interface DocumentDto {
  document_id?: string;
  filename?: string;
  status?: string;
  mime_type?: string;
  storage_path?: string;
  metadata?: Record<string, unknown>;
  lifecycle_status?: string;
  version_group_id?: string | null;
  version_number?: number;
  supersedes_document_id?: string | null;
  version_note?: string | null;
}

function normalizeDocument(payload: DocumentDto = {}) {
  return {
    documentId: payload.document_id || "",
    filename: payload.filename || "documento",
    status: payload.status || "UNKNOWN",
    mimeType: payload.mime_type || "",
    storagePath: payload.storage_path || "",
    metadata: payload.metadata || {},
    lifecycleStatus: payload.lifecycle_status || "ACTIVE",
    versionGroupId: payload.version_group_id || payload.document_id || "",
    versionNumber: Number(payload.version_number || 1),
    supersedesDocumentId: payload.supersedes_document_id || null,
    versionNote: payload.version_note || null,
  };
}

export function uploadDocument(
  apiClient: MaybeClient,
  { file, conversationId }: { file: File; conversationId?: string | null },
) {
  const form = new FormData();
  form.append("file", file);
  form.append(
    "metadata",
    JSON.stringify(createDocumentMetadata(conversationId)),
  );
  form.append("process", "true");

  return requireClient(apiClient)<Parameters<typeof normalizeDocument>[0]>(
    "/api/v1/documents/upload",
    {
      method: "POST",
      body: form,
    },
  ).then(normalizeDocument);
}

export function getDocumentStatus(apiClient: MaybeClient, documentId: string) {
  return requireClient(apiClient)<Parameters<typeof normalizeDocument>[0]>(
    `/api/v1/documents/${documentId}/status`,
    {
      method: "GET",
    },
  ).then(normalizeDocument);
}

interface DocumentMarkdownUpdateDto {
  document_id?: string;
  status?: string;
  markdown_edited_manually?: boolean;
  chunk_count?: number;
}

export function updateDocumentMarkdown(
  apiClient: MaybeClient,
  documentId: string,
  markdown: string,
) {
  return requireClient(apiClient)<DocumentMarkdownUpdateDto>(
    `/api/v1/documents/${documentId}/markdown`,
    {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ markdown }),
    },
  ).then((payload = {}) => ({
    documentId: payload.document_id || documentId,
    status: payload.status || "PROCESSED",
    markdownEditedManually: payload.markdown_edited_manually !== false,
    chunkCount: Number(payload.chunk_count || 0),
  }));
}

interface DocumentReprocessDto {
  document_id?: string;
  status?: string;
}

export function reprocessDocument(apiClient: MaybeClient, documentId: string) {
  return requireClient(apiClient)<DocumentReprocessDto>(
    `/api/v1/documents/${documentId}/reprocess`,
    {
      method: "POST",
    },
  ).then((payload = {}) => ({
    documentId: payload.document_id || documentId,
    status: payload.status || "PROCESSED",
  }));
}

interface DocumentLifecycleUpdateDto {
  document_id?: string;
  lifecycle_status?: string;
  version_group_id?: string;
  version_number?: number;
  version_note?: string | null;
  demoted_document_ids?: string[];
}

export function updateDocumentLifecycle(
  apiClient: MaybeClient,
  documentId: string,
  {
    lifecycleStatus,
    versionNote,
  }: {
    lifecycleStatus: "DRAFT" | "ACTIVE" | "SUPERSEDED";
    versionNote?: string;
  },
) {
  return requireClient(apiClient)<DocumentLifecycleUpdateDto>(
    `/api/v1/documents/${documentId}/lifecycle`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        lifecycle_status: lifecycleStatus,
        version_note: versionNote?.trim() ? versionNote.trim() : null,
      }),
    },
  ).then((payload = {}) => ({
    documentId: payload.document_id || documentId,
    lifecycleStatus: payload.lifecycle_status || lifecycleStatus,
    versionGroupId: payload.version_group_id || documentId,
    versionNumber: Number(payload.version_number || 1),
    versionNote: payload.version_note || null,
    demotedDocumentIds: Array.isArray(payload.demoted_document_ids)
      ? payload.demoted_document_ids
      : [],
  }));
}

export function uploadDocumentVersion(
  apiClient: MaybeClient,
  documentId: string,
  {
    file,
    targetLifecycle = "ACTIVE",
    versionNote,
  }: {
    file: File;
    targetLifecycle?: "ACTIVE" | "DRAFT";
    versionNote?: string;
  },
) {
  const form = new FormData();
  form.append("file", file);
  form.append("target_lifecycle", targetLifecycle);
  form.append("process", "true");
  if (versionNote?.trim()) {
    form.append("version_note", versionNote.trim());
  }

  return requireClient(apiClient)<Parameters<typeof normalizeDocument>[0]>(
    `/api/v1/documents/${documentId}/versions`,
    {
      method: "POST",
      body: form,
    },
  ).then(normalizeDocument);
}

interface DocumentTitleUpdateDto {
  document_id?: string;
  filename?: string;
  previous_filename?: string;
  changed?: boolean;
}

export function renameDocumentTitle(
  apiClient: MaybeClient,
  documentId: string,
  title: string,
) {
  return requireClient(apiClient)<DocumentTitleUpdateDto>(
    `/api/v1/documents/${encodeURIComponent(documentId)}/title`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title }),
    },
  ).then((payload = {}) => ({
    documentId: payload.document_id || documentId,
    filename: payload.filename || title,
    previousFilename: payload.previous_filename || "",
    changed: payload.changed !== false,
  }));
}
