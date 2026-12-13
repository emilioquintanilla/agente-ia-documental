from dataclasses import dataclass
from datetime import datetime


@dataclass(frozen=True)
class DocumentFile:
    document_id: str
    filename: str
    mime_type: str
    status: str
    storage_path: str
    metadata: dict
    created_at: datetime
    updated_at: datetime
    allow_download: bool = True
    processed_at: datetime | None = None
    processing_error: str | None = None


@dataclass(frozen=True)
class DocumentContent:
    document_id: str
    filename: str
    content: str
    chunk_count: int
    mime_type: str = "text/plain"
    status: str = "PROCESSED"
    markdown: str = ""
    markdown_is_fallback: bool = False
    markdown_edited_manually: bool = False
    markdown_updated_at: datetime | None = None
    document_profile: dict | None = None
    processing_error: str | None = None
    can_manage: bool = False
    allow_download: bool = True
    lifecycle_status: str = "ACTIVE"
    version_group_id: str | None = None
    version_number: int = 1
    supersedes_document_id: str | None = None
    version_note: str | None = None


@dataclass(frozen=True)
class DocumentVersionItem:
    document_id: str
    filename: str
    mime_type: str
    status: str
    lifecycle_status: str
    version_group_id: str
    version_number: int
    supersedes_document_id: str | None
    version_note: str | None
    created_at: datetime
    updated_at: datetime
    is_current: bool = False


@dataclass(frozen=True)
class DocumentIssue:
    document_id: str
    filename: str
    mime_type: str
    status: str
    processing_error: str | None
    created_at: datetime
    updated_at: datetime
    can_manage: bool = False
    can_delete: bool = False


@dataclass(frozen=True)
class DocumentDeleteResult:
    document_id: str
    filename: str
    deleted: bool
    file_deleted: bool


@dataclass(frozen=True)
class DocumentDeletion:
    document_id: str
    filename: str
    storage_path: str
    completed_at: datetime | None = None
    file_deleted: bool = False
