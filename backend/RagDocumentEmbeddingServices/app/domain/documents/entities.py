from dataclasses import dataclass
from datetime import datetime
from enum import StrEnum


class DocumentStatus(StrEnum):
    PENDING = "PENDING"
    REINDEX_REQUIRED = "REINDEX_REQUIRED"
    PROCESSING = "PROCESSING"
    PROCESSED = "PROCESSED"
    FAILED = "FAILED"


class DocumentLifecycleStatus(StrEnum):
    DRAFT = "DRAFT"
    ACTIVE = "ACTIVE"
    SUPERSEDED = "SUPERSEDED"


@dataclass(frozen=True)
class Document:
    document_id: str
    filename: str
    storage_path: str
    mime_type: str
    status: DocumentStatus
    metadata: dict | None = None
    owner_user_id: str | None = None
    tenant_id: str | None = None
    extracted_markdown: str | None = None
    markdown_edited_manually: bool = False
    markdown_updated_at: datetime | None = None
    processing_error: str | None = None
    lifecycle_status: str = "ACTIVE"
    version_group_id: str | None = None
    version_number: int = 1
    supersedes_document_id: str | None = None
    version_note: str | None = None
