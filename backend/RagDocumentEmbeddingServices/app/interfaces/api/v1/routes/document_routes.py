import os

from fastapi import APIRouter, Depends, File, Form, Header, Response, UploadFile, status

from app.application.documents.ports.document_reader import DocumentReader
from app.application.documents.use_cases.import_markdown_batch import ImportMarkdownBatch
from app.application.documents.use_cases.ingest_existing_document import IngestExistingDocument
from app.application.documents.use_cases.upload_document import UploadDocument
from app.config.security import (
    build_document_access_metadata,
    can_access_document,
    can_manage_document,
    require_authenticated_user,
    require_upload_user,
    user_id,
)
from typing import Any

from app.domain.documents.exceptions import DocumentNotFoundError
from app.interfaces.api.v1.dependencies import (
    get_document_reader,
    get_document_writer,
    get_ingest_existing_document,
    get_upload_document,
)
from app.interfaces.api.v1.form_utils import detect_mime_type, parse_metadata
from app.interfaces.api.v1.schemas.document_schema import (
    DocumentLifecycleUpdateRequest,
    DocumentLifecycleUpdateResponse,
    DocumentMarkdownUpdateRequest,
    DocumentMarkdownUpdateResponse,
    DocumentProcessResponse,
    DocumentStatusResponse,
    DocumentTitleUpdateRequest,
    DocumentTitleUpdateResponse,
    DocumentUploadResponse,
)

router = APIRouter()


def _is_async_ingest_enabled() -> bool:
    return os.environ.get("ASYNC_INGEST_ENABLED", "false").strip().lower() in {"1", "true", "yes"}


@router.post(
    "/upload", response_model=DocumentUploadResponse,
    responses={409: {"description": "La empresa o el área cambió. Recargar sesión antes de reintentar."}},
)
def upload_document(
    file: UploadFile = File(...),
    metadata: str | None = Form(default=None),
    process: bool = Form(default=True),
    current_user: dict = Depends(require_upload_user),
    use_case: UploadDocument = Depends(get_upload_document),
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
    response: Response = None,  # type: ignore[assignment]
) -> DocumentUploadResponse:
    document_metadata = {
        **parse_metadata(metadata),
        **build_document_access_metadata(current_user),
    }
    clean_key = idempotency_key if isinstance(idempotency_key, str) else None
    async_mode = _is_async_ingest_enabled()
    effective_process = False if async_mode else process
    document = use_case.execute(
        filename=file.filename or "document",
        mime_type=detect_mime_type(file),
        file=file.file,
        metadata=document_metadata,
        process=effective_process,
        idempotency_key=clean_key,
    )
    if response is not None and async_mode and document.status.value == "PENDING":
        response.status_code = status.HTTP_202_ACCEPTED
    return DocumentUploadResponse(
        document_id=document.document_id,
        filename=document.filename,
        status=document.status.value,
        mime_type=document.mime_type,
        storage_path=document.storage_path,
        metadata=document.metadata or {},
        lifecycle_status=getattr(document, "lifecycle_status", "ACTIVE") or "ACTIVE",
        version_group_id=getattr(document, "version_group_id", None) or document.document_id,
        version_number=int(getattr(document, "version_number", 1) or 1),
        supersedes_document_id=getattr(document, "supersedes_document_id", None),
        version_note=getattr(document, "version_note", None),
    )


@router.post(
    "/{document_id}/versions",
    response_model=DocumentUploadResponse,
    responses={409: {"description": "La empresa o el área cambió. Recargar sesión antes de reintentar."}},
)
def upload_document_version(
    document_id: str,
    file: UploadFile = File(...),
    target_lifecycle: str = Form(default="ACTIVE"),
    version_note: str | None = Form(default=None),
    process: bool = Form(default=True),
    current_user: dict = Depends(require_authenticated_user),
    reader: DocumentReader = Depends(get_document_reader),
    use_case: UploadDocument = Depends(get_upload_document),
) -> DocumentUploadResponse:
    base_document = reader.get_by_id(document_id)
    if base_document is None or not can_manage_document(current_user, base_document):
        raise DocumentNotFoundError(f"Document {document_id} was not found.")
    actor_metadata = build_document_access_metadata(current_user)
    new_document = use_case.execute_new_version(
        base_document_id=document_id,
        filename=file.filename or base_document.filename,
        mime_type=detect_mime_type(file),
        file=file.file,
        actor_metadata=actor_metadata,
        target_lifecycle=target_lifecycle,
        version_note=version_note,
        process=process,
        actor_user_id=user_id(current_user),
        authorize=lambda locked_base: can_manage_document(current_user, locked_base),
    )
    return DocumentUploadResponse(
        document_id=new_document.document_id,
        filename=new_document.filename,
        status=new_document.status.value,
        mime_type=new_document.mime_type,
        storage_path=new_document.storage_path,
        metadata=new_document.metadata or {},
        lifecycle_status=new_document.lifecycle_status,
        version_group_id=new_document.version_group_id or new_document.document_id,
        version_number=new_document.version_number,
        supersedes_document_id=new_document.supersedes_document_id,
        version_note=new_document.version_note,
    )


@router.patch(
    "/{document_id}/lifecycle",
    response_model=DocumentLifecycleUpdateResponse,
    responses={409: {"description": "Document is being modified."}},
)
def update_document_lifecycle(
    document_id: str,
    payload: DocumentLifecycleUpdateRequest,
    current_user: dict = Depends(require_authenticated_user),
    reader: DocumentReader = Depends(get_document_reader),
    writer: Any = Depends(get_document_writer),
) -> DocumentLifecycleUpdateResponse:
    document = reader.get_by_id(document_id)
    if document is None or not can_manage_document(current_user, document):
        raise DocumentNotFoundError(f"Document {document_id} was not found.")
    updated, superseded_ids = writer.update_lifecycle_status(
        document_id,
        payload.lifecycle_status,
        version_note=payload.version_note,
        actor_user_id=user_id(current_user),
        authorize=lambda locked_doc: can_manage_document(current_user, locked_doc),
    )
    return DocumentLifecycleUpdateResponse(
        document_id=updated.document_id,
        lifecycle_status=updated.lifecycle_status,
        version_group_id=updated.version_group_id or updated.document_id,
        version_number=updated.version_number,
        version_note=updated.version_note,
        superseded_document_ids=superseded_ids,
    )


@router.patch(
    "/{document_id}/title",
    response_model=DocumentTitleUpdateResponse,
    responses={409: {"description": "Document is being modified."}},
)
def update_document_title(
    document_id: str,
    payload: DocumentTitleUpdateRequest,
    current_user: dict = Depends(require_authenticated_user),
    reader: DocumentReader = Depends(get_document_reader),
    writer: Any = Depends(get_document_writer),
) -> DocumentTitleUpdateResponse:
    document = reader.get_by_id(document_id)
    if document is None or not can_manage_document(current_user, document):
        raise DocumentNotFoundError(f"Document {document_id} was not found.")
    updated, previous_filename, changed = writer.update_document_title(
        document_id,
        payload.title,
        actor_user_id=user_id(current_user),
        authorize=lambda locked_doc: can_manage_document(current_user, locked_doc),
    )
    return DocumentTitleUpdateResponse(
        document_id=updated.document_id,
        filename=updated.filename,
        previous_filename=previous_filename,
        changed=changed,
    )


@router.post("/import-batch")
def import_markdown_batch(
    files: list[UploadFile] = File(...),
    process: bool = Form(default=True),
    current_user: dict = Depends(require_upload_user),
    use_case: UploadDocument = Depends(get_upload_document),
) -> dict:
    batch_use_case = ImportMarkdownBatch(use_case)
    base_metadata = build_document_access_metadata(current_user)
    if len(files) == 1 and (files[0].filename or "").lower().endswith(".zip"):
        raw = files[0].file.read(25 * 1024 * 1024)
        return batch_use_case.execute_zip(raw, base_metadata=base_metadata, process=process).to_dict()
    entries = [(item.filename or "note.md", item.file.read(5 * 1024 * 1024)) for item in files]
    return batch_use_case.execute_files(entries, base_metadata=base_metadata, process=process).to_dict()


@router.post(
    "/{document_id}/process", response_model=DocumentProcessResponse,
    responses={409: {"description": "Document is being modified."}},
)
@router.post(
    "/{document_id}/reindex", response_model=DocumentProcessResponse,
    responses={409: {"description": "Document is being modified."}},
)
def process_document(
    document_id: str,
    current_user: dict = Depends(require_authenticated_user),
    reader: DocumentReader = Depends(get_document_reader),
    use_case: IngestExistingDocument = Depends(get_ingest_existing_document),
    force_reconvert: bool = False,
) -> DocumentProcessResponse:
    document = reader.get_by_id(document_id)
    if document is None or not can_manage_document(current_user, document):
        raise DocumentNotFoundError(f"Document {document_id} was not found.")
    kwargs: dict = {"authorize": lambda locked_document: can_manage_document(current_user, locked_document)}
    if force_reconvert:
        kwargs["force_reconvert"] = True
        kwargs["actor_user_id"] = user_id(current_user)
    use_case.execute(document_id, **kwargs)
    return DocumentProcessResponse(document_id=document_id, status="PROCESSED")


@router.post(
    "/{document_id}/reprocess",
    response_model=DocumentProcessResponse,
    responses={409: {"description": "Document is being modified."}},
)
def reprocess_document(
    document_id: str,
    current_user: dict = Depends(require_authenticated_user),
    reader: DocumentReader = Depends(get_document_reader),
    use_case: IngestExistingDocument = Depends(get_ingest_existing_document),
) -> DocumentProcessResponse:
    document = reader.get_by_id(document_id)
    if document is None or not can_manage_document(current_user, document):
        raise DocumentNotFoundError(f"Document {document_id} was not found.")
    use_case.execute(
        document_id,
        authorize=lambda locked_document: can_manage_document(current_user, locked_document),
        force_reconvert=True,
        actor_user_id=user_id(current_user),
    )
    return DocumentProcessResponse(document_id=document_id, status="PROCESSED")


@router.put(
    "/{document_id}/markdown",
    response_model=DocumentMarkdownUpdateResponse,
    responses={409: {"description": "Document is being modified."}},
)
def update_document_markdown(
    document_id: str,
    payload: DocumentMarkdownUpdateRequest,
    current_user: dict = Depends(require_authenticated_user),
    reader: DocumentReader = Depends(get_document_reader),
    use_case: IngestExistingDocument = Depends(get_ingest_existing_document),
) -> DocumentMarkdownUpdateResponse:
    document = reader.get_by_id(document_id)
    if document is None or not can_manage_document(current_user, document):
        raise DocumentNotFoundError(f"Document {document_id} was not found.")
    chunk_count = use_case.execute(
        document_id,
        authorize=lambda locked_document: can_manage_document(current_user, locked_document),
        override_markdown=payload.markdown,
        actor_user_id=user_id(current_user),
    )
    return DocumentMarkdownUpdateResponse(
        document_id=document_id,
        status="PROCESSED",
        markdown_edited_manually=True,
        chunk_count=int(chunk_count or 0),
    )


@router.get("/{document_id}/status", response_model=DocumentStatusResponse)
def document_status(
    document_id: str,
    current_user: dict = Depends(require_authenticated_user),
    reader: DocumentReader = Depends(get_document_reader),
) -> DocumentStatusResponse:
    document = reader.get_by_id(document_id)
    if document is None:
        raise DocumentNotFoundError(f"Document {document_id} was not found.")
    if not can_access_document(current_user, document):
        raise DocumentNotFoundError(f"Document {document_id} was not found.")
    return DocumentStatusResponse(
        document_id=document.document_id,
        filename=document.filename,
        status=document.status.value,
        mime_type=document.mime_type,
        storage_path=document.storage_path,
        processing_error=document.processing_error,
        lifecycle_status=document.lifecycle_status,
        version_group_id=document.version_group_id or document.document_id,
        version_number=document.version_number,
        supersedes_document_id=document.supersedes_document_id,
        version_note=document.version_note,
    )
