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


class DocumentStatusResponse(BaseModel):
    document_id: str
    filename: str
    status: str
    mime_type: str
    storage_path: str
    processing_error: str | None = None


class DocumentUploadResponse(BaseModel):
    document_id: str
    filename: str
    status: str
    mime_type: str
    storage_path: str
    metadata: dict
