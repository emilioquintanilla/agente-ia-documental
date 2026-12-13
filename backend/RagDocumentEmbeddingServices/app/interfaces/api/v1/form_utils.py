import json
import mimetypes
from pathlib import Path

from fastapi import UploadFile

from app.shared.constants import MAX_METADATA_BYTES
from app.shared.errors import PayloadTooLarge, ValidationError

_EXTENSION_MIME_TYPES = {
    ".pdf": "application/pdf",
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".md": "text/markdown",
    ".markdown": "text/markdown",
    ".txt": "text/plain",
    ".csv": "text/csv",
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".tif": "image/tiff",
    ".tiff": "image/tiff",
}


def parse_metadata(metadata: str | None) -> dict:
    if not metadata:
        return {}
    if len(metadata.encode("utf-8")) > MAX_METADATA_BYTES:
        raise PayloadTooLarge("Document metadata exceeds 64 KiB.")
    try:
        payload = json.loads(metadata)
    except json.JSONDecodeError as exc:
        raise ValidationError("metadata must be a valid JSON object.") from exc
    if not isinstance(payload, dict):
        raise ValidationError("metadata must be a valid JSON object.")
    return payload


def detect_mime_type(file: UploadFile) -> str:
    declared = (file.content_type or "").split(";", 1)[0].strip().lower()
    suffix = Path(file.filename or "").suffix.lower()
    if declared and declared != "application/octet-stream":
        return declared
    if suffix in _EXTENSION_MIME_TYPES:
        return _EXTENSION_MIME_TYPES[suffix]
    return mimetypes.guess_type(file.filename or "")[0] or declared or "application/octet-stream"
