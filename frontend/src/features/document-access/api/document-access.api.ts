import type {
  DocumentContentView,
  DocumentIssueItem,
  DocumentItem,
  DocumentProfile,
  DocumentVersionItem,
} from "@/entities/document/model/types.ts";
import type { MaybeClient } from "@/shared/api/types.ts";
import { requireClient } from "@/shared/api/types.ts";
export type Assignment = ReturnType<typeof normalizeAssignment>;
export type Notification = ReturnType<typeof normalizeNotification>;
interface AssignmentDto {
  assignment_id?: string;
  document_id?: string;
  filename?: string | null;
  tenant_id?: string;
  assigned_to_user_id?: string;
  assigned_by_user_id?: string;
  assigned_by_role?: string;
  status?: string;
  rejection_reason?: string;
  signature_value?: string;
  signed_at?: string;
  due_at?: string;
  allow_download?: boolean;
  metadata?: Record<string, unknown>;
  created_at?: string;
  updated_at?: string;
}
interface NotificationDto {
  notification_id?: string;
  tenant_id?: string;
  recipient_user_id?: string;
  actor_user_id?: string;
  document_id?: string;
  assignment_id?: string;
  type?: string;
  title?: string;
  body?: string;
  status?: string;
  metadata?: Record<string, unknown>;
  read_at?: string;
  created_at?: string;
}
interface DocumentContentDto {
  document_id?: string;
  filename?: string;
  content?: string;
  markdown?: string;
  chunk_count?: number;
  mime_type?: string;
  status?: string;
  lifecycle_status?: string;
  version_group_id?: string | null;
  version_number?: number;
  supersedes_document_id?: string | null;
  version_note?: string | null;
  markdown_is_fallback?: boolean;
  markdown_edited_manually?: boolean;
  markdown_updated_at?: string | null;
  document_profile?: Record<string, unknown> | null;
  processing_error?: string | null;
  can_manage?: boolean;
  allow_download?: boolean;
}
interface DocumentVersionDto {
  document_id?: string;
  filename?: string;
  mime_type?: string;
  status?: string;
  lifecycle_status?: string;
  version_group_id?: string | null;
  version_number?: number;
  supersedes_document_id?: string | null;
  version_note?: string | null;
  processed_at?: string | null;
  created_at?: string;
  updated_at?: string;
  is_current?: boolean;
}
interface DocumentVersionListDto {
  version_group_id?: string;
  items?: DocumentVersionDto[];
}
interface DocumentIssueDto {
  document_id?: string;
  filename?: string;
  mime_type?: string;
  status?: string;
  processing_error?: string | null;
  created_at?: string;
  updated_at?: string;
  can_manage?: boolean;
  can_delete?: boolean;
}

const OFFICE_MIME_TYPES = new Set([
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
]);

export function isOfficeBinaryDocument(
  mimeType?: string,
  filename?: string,
): boolean {
  const normalizedMime = (mimeType || "").split(";", 1)[0].trim().toLowerCase();
  if (OFFICE_MIME_TYPES.has(normalizedMime)) return true;
  const lowerName = (filename || "").trim().toLowerCase();
  return (
    lowerName.endsWith(".docx") ||
    lowerName.endsWith(".xlsx") ||
    lowerName.endsWith(".pptx")
  );
}

export function resolveInitialViewerTab(
  mimeType?: string,
  filename?: string,
): "original" | "markdown" {
  return isOfficeBinaryDocument(mimeType, filename) ? "markdown" : "original";
}

function readFilenameFromDisposition(
  contentDisposition: string,
  fallback: string,
) {
  const disposition = contentDisposition || "";
  const extended = /(?:^|;)\s*filename\*=utf-8''([^;]+)/i.exec(disposition);
  if (extended) {
    try {
      return decodeURIComponent(extended[1].trim()) || fallback;
    } catch {
      // Use the legacy filename field when the extended value is malformed.
    }
  }
  const match = /(?:^|;)\s*filename=(?:"([^"]*)"|([^;]*))/i.exec(disposition);
  return match?.[1] || match?.[2]?.trim() || fallback;
}

export async function getDocumentPreview(
  apiClient: MaybeClient,
  document: DocumentItem,
) {
  const response = await requireClient(apiClient)(
    `/api/v1/documents/${document.documentId}/preview`,
    {
      method: "GET",
      responseType: "blob",
    },
  );

  return {
    blob: response.blob,
    url: URL.createObjectURL(response.blob),
    contentType: response.contentType,
    filename: readFilenameFromDisposition(
      response.contentDisposition,
      document.filename,
    ),
  };
}

export async function downloadDocument(
  apiClient: MaybeClient,
  document: DocumentItem,
) {
  const response = await requireClient(apiClient)(
    `/api/v1/documents/${document.documentId}/download`,
    {
      method: "GET",
      responseType: "blob",
    },
  );
  const filename = readFilenameFromDisposition(
    response.contentDisposition,
    document.filename,
  );
  const url = URL.createObjectURL(response.blob);
  const anchor = documentNode().createElement("a");

  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = "none";
  documentNode().body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
}

export function getDocumentContent(
  apiClient: MaybeClient,
  documentId: string,
): Promise<DocumentContentView> {
  return requireClient(apiClient)<DocumentContentDto>(
    `/api/v1/documents/${documentId}/content`,
    {
      method: "GET",
    },
  ).then(normalizeDocumentContent);
}

export function listDocumentVersions(
  apiClient: MaybeClient,
  documentId: string,
): Promise<{ versionGroupId: string; items: DocumentVersionItem[] }> {
  return requireClient(apiClient)<DocumentVersionListDto>(
    `/api/v1/documents/${documentId}/versions`,
    {
      method: "GET",
    },
  ).then((payload = {}) => ({
    versionGroupId: payload.version_group_id || documentId,
    items: Array.isArray(payload.items)
      ? payload.items.map(normalizeDocumentVersion)
      : [],
  }));
}

export function listDocumentIssues(apiClient: MaybeClient, offset: number = 0) {
  return listPage(apiClient, "issues", offset, normalizeDocumentIssue);
}

export function deleteDocument(apiClient: MaybeClient, documentId: string) {
  return requireClient(apiClient)(`/api/v1/documents/${documentId}`, {
    method: "DELETE",
  });
}

export function listAssignedToMe(apiClient: MaybeClient, offset: number = 0) {
  return listPage(apiClient, "assigned-to-me", offset, normalizeAssignment);
}

export function listManagedByMe(apiClient: MaybeClient, offset: number = 0) {
  return listPage(apiClient, "managed-by-me", offset, normalizeAssignment);
}

export async function listNotifications(
  apiClient: MaybeClient,
  offset: number = 0,
) {
  const payload = await requireClient(apiClient)<{
    items: NotificationDto[];
    has_more: boolean;
    offset: number;
    unread_count?: number;
  }>(`/api/v1/documents/notifications?limit=50&offset=${offset}`, {
    method: "GET",
  });
  return {
    items: payload.items.map(normalizeNotification),
    hasMore: payload.has_more,
    nextOffset: payload.offset + payload.items.length,
    ...(typeof payload.unread_count === "number"
      ? { unreadCount: payload.unread_count }
      : {}),
  };
}

export function markAllNotificationsRead(apiClient: MaybeClient) {
  return requireClient(apiClient)<{ updated: number }>(
    "/api/v1/documents/notifications/read-all",
    { method: "POST" },
  );
}

export interface AssignmentEvent {
  eventId: string;
  assignmentId: string;
  actorUserId: string;
  action: string;
  reason: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export async function listAssignmentEvents(
  apiClient: MaybeClient,
  assignmentId: string,
  offset: number = 0,
) {
  const payload = await requireClient(apiClient)<{
    items: Array<{
      event_id?: string;
      assignment_id?: string;
      actor_user_id?: string;
      action?: string;
      reason?: string | null;
      metadata?: Record<string, unknown>;
      created_at?: string;
    }>;
    has_more: boolean;
    offset: number;
  }>(
    `/api/v1/documents/assignments/${encodeURIComponent(assignmentId)}/events?limit=50&offset=${offset}`,
    { method: "GET" },
  );
  return {
    items: (payload.items || []).map((ev): AssignmentEvent => ({
      eventId: ev.event_id || "",
      assignmentId: ev.assignment_id || "",
      actorUserId: String(ev.actor_user_id || ""),
      action: ev.action || "",
      reason: ev.reason || "",
      metadata: ev.metadata || {},
      createdAt: ev.created_at || "",
    })),
    hasMore: payload.has_more,
    nextOffset: payload.offset + (payload.items?.length || 0),
  };
}

async function listPage<T, R>(
  apiClient: MaybeClient,
  path: string,
  offset: number,
  normalize: (item: T) => R,
) {
  const payload = await requireClient(apiClient)<{
    items: T[];
    has_more: boolean;
    offset: number;
  }>(`/api/v1/documents/${path}?limit=50&offset=${offset}`, { method: "GET" });
  return {
    items: payload.items.map(normalize),
    hasMore: payload.has_more,
    nextOffset: payload.offset + payload.items.length,
  };
}

export function markNotificationRead(
  apiClient: MaybeClient,
  notificationId: string,
) {
  return requireClient(apiClient)<Parameters<typeof normalizeNotification>[0]>(
    `/api/v1/documents/notifications/${notificationId}/read`,
    { method: "POST" },
  ).then(normalizeNotification);
}

export function assignDocument(
  apiClient: MaybeClient,
  documentId: string,
  payload: {
    userId: string;
    allowDownload?: boolean;
    dueAt?: string;
    metadata?: Record<string, unknown>;
  },
) {
  return requireClient(apiClient)<Parameters<typeof normalizeAssignment>[0]>(
    `/api/v1/documents/${documentId}/assignments`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        assigned_to_user_id: String(payload.userId),
        allow_download: payload.allowDownload !== false,
        due_at: payload.dueAt ? new Date(payload.dueAt).toISOString() : null,
        metadata: payload.metadata || {},
      }),
    },
  ).then(normalizeAssignment);
}

export function acceptAssignment(
  apiClient: MaybeClient,
  assignmentId: string,
  reason: string = "",
) {
  return updateAssignmentAction(apiClient, assignmentId, "accept", { reason });
}

export function rejectAssignment(
  apiClient: MaybeClient,
  assignmentId: string,
  reason: string = "",
) {
  return updateAssignmentAction(apiClient, assignmentId, "reject", { reason });
}

export function signAssignment(
  apiClient: MaybeClient,
  assignmentId: string,
  signatureValue: string = "",
) {
  return updateAssignmentAction(apiClient, assignmentId, "sign", {
    signature_value: signatureValue,
  });
}

export function cancelAssignment(
  apiClient: MaybeClient,
  assignmentId: string,
  reason: string = "",
) {
  return updateAssignmentAction(apiClient, assignmentId, "cancel", { reason });
}

function updateAssignmentAction(
  apiClient: MaybeClient,
  assignmentId: string,
  action: string,
  payload: Record<string, unknown>,
) {
  return requireClient(apiClient)<Parameters<typeof normalizeAssignment>[0]>(
    `/api/v1/documents/assignments/${assignmentId}/${action}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    },
  ).then(normalizeAssignment);
}

function normalizeAssignment(assignment: AssignmentDto = {}) {
  return {
    assignmentId: assignment.assignment_id || "",
    documentId: assignment.document_id || "",
    filename: assignment.filename || "",
    tenantId: assignment.tenant_id || "",
    assignedToUserId: String(assignment.assigned_to_user_id || ""),
    assignedByUserId: String(assignment.assigned_by_user_id || ""),
    assignedByRole: assignment.assigned_by_role || "",
    status: assignment.status || "PENDING",
    rejectionReason: assignment.rejection_reason || "",
    signatureValue: assignment.signature_value || "",
    signedAt: assignment.signed_at || "",
    dueAt: assignment.due_at || "",
    allowDownload: assignment.allow_download !== false,
    metadata: assignment.metadata || {},
    createdAt: assignment.created_at || "",
    updatedAt: assignment.updated_at || "",
  };
}

function normalizeNotification(notification: NotificationDto = {}) {
  return {
    notificationId: notification.notification_id || "",
    tenantId: notification.tenant_id || "",
    recipientUserId: String(notification.recipient_user_id || ""),
    actorUserId: String(notification.actor_user_id || ""),
    documentId: notification.document_id || "",
    assignmentId: notification.assignment_id || "",
    type: notification.type || "",
    title: notification.title || "Notificacion",
    body: notification.body || "",
    status: notification.status || "UNREAD",
    metadata: notification.metadata || {},
    readAt: notification.read_at || "",
    createdAt: notification.created_at || "",
  };
}

function normalizeDocumentProfile(
  raw: Record<string, unknown> | null | undefined,
): DocumentProfile | null {
  if (!raw || typeof raw !== "object") return null;
  const officialTitle =
    typeof raw.official_title === "string" ? raw.official_title.trim() : "";
  const documentType =
    typeof raw.document_type === "string" ? raw.document_type.trim() : "";
  const executiveSummary =
    typeof raw.executive_summary === "string"
      ? raw.executive_summary.trim()
      : "";

  const keyAttributes: Array<{ label: string; value: string }> = [];
  const rawAttrs = raw.key_attributes;
  if (Array.isArray(rawAttrs)) {
    for (const entry of rawAttrs) {
      if (!entry || typeof entry !== "object") continue;
      const record = entry as Record<string, unknown>;
      const label = String(record.label ?? record.key ?? "").trim();
      const value = String(record.value ?? "").trim();
      if (label && value) keyAttributes.push({ label, value });
    }
  } else if (rawAttrs && typeof rawAttrs === "object") {
    for (const [k, v] of Object.entries(rawAttrs as Record<string, unknown>)) {
      const label = k.trim();
      const value = v == null ? "" : String(v).trim();
      if (label && value) keyAttributes.push({ label, value });
    }
  }

  const mainSections = Array.isArray(raw.main_sections)
    ? raw.main_sections
        .map((item) => (typeof item === "string" ? item.trim() : ""))
        .filter(Boolean)
    : [];

  if (
    !officialTitle &&
    !executiveSummary &&
    !keyAttributes.length &&
    !mainSections.length
  ) {
    return null;
  }

  return {
    officialTitle: officialTitle || "Documento",
    documentType: documentType || "documento informativo",
    executiveSummary,
    keyAttributes,
    mainSections,
  };
}

function normalizeDocumentContent(
  payload: DocumentContentDto = {},
): DocumentContentView {
  const markdown = payload.markdown || payload.content || "";
  return {
    documentId: payload.document_id || "",
    filename: payload.filename || "documento",
    content: payload.content || markdown,
    markdown,
    chunkCount: Number(payload.chunk_count || 0),
    mimeType: payload.mime_type || "text/plain",
    status: payload.status || "PROCESSED",
    lifecycleStatus: payload.lifecycle_status || "ACTIVE",
    versionGroupId: payload.version_group_id || payload.document_id || "",
    versionNumber: Number(payload.version_number || 1),
    supersedesDocumentId: payload.supersedes_document_id || null,
    versionNote: payload.version_note || null,
    markdownIsFallback: Boolean(payload.markdown_is_fallback),
    markdownEditedManually: Boolean(payload.markdown_edited_manually),
    markdownUpdatedAt: payload.markdown_updated_at || null,
    documentProfile: normalizeDocumentProfile(payload.document_profile),
    processingError: payload.processing_error || null,
    canManage: Boolean(payload.can_manage),
    allowDownload: payload.allow_download !== false,
  };
}

function normalizeDocumentVersion(
  version: DocumentVersionDto = {},
): DocumentVersionItem {
  return {
    documentId: version.document_id || "",
    filename: version.filename || "documento",
    mimeType: version.mime_type || "application/octet-stream",
    status: version.status || "PROCESSED",
    lifecycleStatus: version.lifecycle_status || "ACTIVE",
    versionGroupId: version.version_group_id || version.document_id || "",
    versionNumber: Number(version.version_number || 1),
    supersedesDocumentId: version.supersedes_document_id || null,
    versionNote: version.version_note || null,
    processedAt: version.processed_at || null,
    createdAt: version.created_at || "",
    updatedAt: version.updated_at || "",
    isCurrent: Boolean(version.is_current),
  };
}

function normalizeDocumentIssue(
  issue: DocumentIssueDto = {},
): DocumentIssueItem {
  return {
    documentId: issue.document_id || "",
    filename: issue.filename || "documento",
    mimeType: issue.mime_type || "application/octet-stream",
    status: issue.status || "FAILED",
    processingError: issue.processing_error || null,
    createdAt: issue.created_at || "",
    updatedAt: issue.updated_at || "",
    canManage: Boolean(issue.can_manage),
    canDelete: Boolean(issue.can_delete),
  };
}

function documentNode() {
  return window.document;
}
