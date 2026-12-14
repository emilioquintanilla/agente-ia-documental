from pathlib import PurePosixPath

from app.shared.errors import ValidationError

MAX_DOCUMENT_TITLE_LENGTH = 180

# Known file extensions that cannot be swapped in place to avoid MIME mismatches.
KNOWN_FILE_EXTENSIONS = frozenset(
    {
        ".pdf",
        ".docx",
        ".doc",
        ".xlsx",
        ".xls",
        ".pptx",
        ".ppt",
        ".md",
        ".markdown",
        ".txt",
        ".csv",
        ".tsv",
        ".json",
        ".xml",
        ".yaml",
        ".yml",
        ".html",
        ".htm",
        ".rtf",
        ".odt",
        ".ods",
        ".odp",
        ".zip",
        ".tar",
        ".gz",
        ".exe",
        ".sh",
        ".bat",
        ".cmd",
        ".ps1",
        ".js",
        ".ts",
        ".py",
        ".png",
        ".jpg",
        ".jpeg",
        ".gif",
        ".webp",
        ".svg",
    }
)


def extract_safe_extension(filename: str) -> str:
    """Returns a valid file extension (including leading dot) or empty string."""
    suffix = PurePosixPath((filename or "").strip()).suffix
    if not suffix or len(suffix) > 15:
        return ""
    ext_body = suffix[1:]
    if not ext_body.isalnum():
        return ""
    return suffix


def normalize_document_title(raw_title: str, current_filename: str) -> str:
    """Validates and normalizes a user-provided document title while preserving original extension."""
    if not isinstance(raw_title, str):
        raise ValidationError("El título del documento es obligatorio.")

    cleaned = raw_title.strip()
    if not cleaned:
        raise ValidationError("El título del documento no puede estar vacío.")

    if "/" in cleaned or "\\" in cleaned or ".." in cleaned:
        raise ValidationError("El título contiene caracteres no permitidos (/, \\ o ..).")

    if any(ord(ch) < 32 or ord(ch) == 127 for ch in cleaned):
        raise ValidationError("El título contiene caracteres de control no permitidos.")

    orig_ext = extract_safe_extension(current_filename)
    if orig_ext:
        if cleaned.lower().endswith(orig_ext.lower()):
            base = cleaned[: -len(orig_ext)].rstrip()
            if not base or not base.strip("."):
                raise ValidationError("El título del documento no puede estar vacío.")
            candidate = f"{base}{orig_ext}"
        else:
            typed_ext = PurePosixPath(cleaned).suffix.lower()
            if typed_ext and typed_ext in KNOWN_FILE_EXTENSIONS and typed_ext != orig_ext.lower():
                raise ValidationError(
                    f"No se puede cambiar la extensión original del archivo ({orig_ext})."
                )
            if not cleaned.strip("."):
                raise ValidationError("El título del documento no puede estar vacío.")
            candidate = f"{cleaned}{orig_ext}"
    else:
        if not cleaned.strip("."):
            raise ValidationError("El título del documento no puede estar vacío.")
        candidate = cleaned

    if len(candidate) > MAX_DOCUMENT_TITLE_LENGTH:
        raise ValidationError(
            f"El título resultante supera el máximo permitido de {MAX_DOCUMENT_TITLE_LENGTH} caracteres."
        )

    return candidate
