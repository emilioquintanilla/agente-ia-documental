import type { Metadata } from "@/shared/api/types.ts";
export type DocumentLifecycleStatus = "DRAFT" | "ACTIVE" | "SUPERSEDED";
export interface DocumentItem {
  documentId: string;
  filename: string;
  status: string;
  mimeType?: string;
  chunkCount?: number;
  updatedAt?: string;
  createdAt?: string;
  processedAt?: string | null;
  snippet?: string;
  isFavorite?: boolean;
  size_bytes?: number;
  lifecycleStatus?: DocumentLifecycleStatus | string;
  versionGroupId?: string;
  versionNumber?: number;
  supersedesDocumentId?: string | null;
  versionNote?: string | null;
}
export interface Folder {
  folderId: string;
  name: string;
  parentFolderId: string | null;
  ownerUserId: string;
  metadata: Metadata;
  documentCount: number;
  createdAt: string;
  updatedAt: string;
}
export interface DocumentProfile {
  officialTitle: string;
  documentType: string;
  executiveSummary: string;
  keyAttributes: Array<{ label: string; value: string }>;
  mainSections: string[];
}
export interface DocumentVersionItem {
  documentId: string;
  filename: string;
  mimeType: string;
  status: string;
  lifecycleStatus: DocumentLifecycleStatus | string;
  versionGroupId: string;
  versionNumber: number;
  supersedesDocumentId: string | null;
  versionNote: string | null;
  processedAt: string | null;
  createdAt: string;
  updatedAt: string;
  isCurrent: boolean;
}
export interface DocumentContentView {
  documentId: string;
  filename: string;
  content: string;
  markdown: string;
  chunkCount: number;
  mimeType: string;
  status: string;
  lifecycleStatus: DocumentLifecycleStatus | string;
  versionGroupId: string;
  versionNumber: number;
  supersedesDocumentId: string | null;
  versionNote: string | null;
  markdownIsFallback: boolean;
  markdownEditedManually: boolean;
  markdownUpdatedAt: string | null;
  documentProfile: DocumentProfile | null;
  processingError: string | null;
  canManage: boolean;
  allowDownload: boolean;
}
export interface DocumentIssueItem {
  documentId: string;
  filename: string;
  mimeType: string;
  status: string;
  processingError: string | null;
  createdAt: string;
  updatedAt: string;
  canManage: boolean;
  canDelete: boolean;
}
export interface DocumentPreview {
  url: string;
  contentType: string;
  filename: string;
  page?: number | null;
  section?: string | null;
  highlightText?: string | null;
}
export interface SearchFilters {
  query?: string;
  status?: string;
  lifecycleStatus?: string;
  mimeType?: string;
  source?: string;
  limit?: number;
  offset?: number;
  sort?: string;
}
