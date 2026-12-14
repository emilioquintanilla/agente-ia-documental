from typing import Literal

from pydantic import BaseModel, Field

from app.shared.constants import MAX_EXTRACTED_CHARACTERS


class DocumentProcessResponse(BaseModel):
    document_id: str
    status: str


class DocumentMarkdownUpdateRequest(BaseModel):
    markdown: str = Field(..., min_length=1, max_length=MAX_EXTRACTED_CHARACTERS)


class DocumentMarkdownUpdateResponse(BaseModel):
    document_id: str
    status: str
    markdown_edited_manually: bool
    chunk_count: int


class DocumentLifecycleUpdateRequest(BaseModel):
    lifecycle_status: Literal["DRAFT", "ACTIVE", "SUPERSEDED"]
    version_note: str | None = Field(default=None, max_length=500)


class DocumentLifecycleUpdateResponse(BaseModel):
    document_id: str
    lifecycle_status: str
    version_group_id: str
    version_number: int
    version_note: str | None = None
    superseded_document_ids: list[str] = Field(default_factory=list)


class DocumentTitleUpdateRequest(BaseModel):
    title: str = Field(..., min_length=1, max_length=200)


class DocumentTitleUpdateResponse(BaseModel):
    document_id: str
    filename: str
    previous_filename: str
    changed: bool = True


class DocumentStatusResponse(BaseModel):
    document_id: str
    filename: str
    status: str
    mime_type: str
    storage_path: str
    processing_error: str | None = None
    lifecycle_status: str = "ACTIVE"
    version_group_id: str | None = None
    version_number: int = 1
    supersedes_document_id: str | None = None
    version_note: str | None = None


class DocumentUploadResponse(BaseModel):
    document_id: str
    filename: str
    status: str
    mime_type: str
    storage_path: str
    metadata: dict
    lifecycle_status: str = "ACTIVE"
    version_group_id: str | None = None
    version_number: int = 1
    supersedes_document_id: str | None = None
    version_note: str | None = None
