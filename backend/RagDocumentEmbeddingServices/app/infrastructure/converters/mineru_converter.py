"""Local-only MinerU 4.x document converter executed in an isolated sequential subprocess.

Strictly enforces:
- 100 % local execution (never passes --remote, --remote-url, or --api-key; strips remote env vars).
- Concurrency = 1 via process-wide lock so peak RAM stays bounded on 4 GB servers.
- Subprocess exit releases 100 % of MinerU memory (0 MB idle during chat).
- Office documents (.docx, .xlsx, .pptx) always run with --tier flash (local DocVortex).
- PDFs run with the tenant-selected tier clamped to DOCUMENT_PARSER_MAX_TIER, and safely fall back
  to local flash (--ocr-mode txt) with a clear WARNING if local ONNX/VLM weights are not downloaded yet.
"""

from __future__ import annotations

import logging
import os
from pathlib import Path
import re
import shutil
import subprocess
import tempfile
import threading

from app.infrastructure.extractors.office_extractor import _validate_zip_archive
from app.shared.constants import MAX_DOCUMENT_BYTES, MAX_EXTRACTED_CHARACTERS
from app.shared.errors import ExtractionError
from app.shared.utils import normalize_text

logger = logging.getLogger(__name__)

PDF_MIME_TYPE = "application/pdf"
DOCX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
XLSX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
PPTX_MIME_TYPE = "application/vnd.openxmlformats-officedocument.presentationml.presentation"

OFFICE_MIME_TYPES = frozenset({DOCX_MIME_TYPE, XLSX_MIME_TYPE, PPTX_MIME_TYPE})
MINERU_SUPPORTED_MIME_TYPES = {PDF_MIME_TYPE, *OFFICE_MIME_TYPES}

VALID_TIERS = ("flash", "basic", "standard")
TIER_RANK = {tier: idx for idx, tier in enumerate(VALID_TIERS)}
DEFAULT_PARSER_TIER = "flash"
DEFAULT_MAX_PARSER_TIER = "basic"
DEFAULT_MINERU_HOME = "/app/mineru_home"
DEFAULT_MINERU_TIMEOUT_SECONDS = 300

_MISSING_MODEL_MARKERS = (
    "is not ready under",
    "models download",
    "missing or invalid",
    "model repo",
    "mineru-4_models_",
    "model_not_found",
)

# Linear-time patterns to strip inline Base64 images emitted by Markdown converters without touching
# real prose, headings, or Markdown tables.
_MD_DATA_IMAGE_RE = re.compile(
    r"!\[[^\]]*\]\(\s*<?data:image/[^)]+\)",
    re.IGNORECASE,
)
_HTML_DATA_IMG_RE = re.compile(
    r"<img\b[^>]*\bsrc\s*=\s*(?:\"data:image/[^\"]*\"|'data:image/[^']*'|data:image/[^\s>]+)[^>]*>",
    re.IGNORECASE,
)
_MD_REF_DATA_IMAGE_RE = re.compile(
    r"^\s*\[[^\]]+\]:\s*<?data:image/[A-Za-z0-9.+-]+;base64,[A-Za-z0-9+/=\r\n]+>?\s*$",
    re.IGNORECASE | re.MULTILINE,
)
_RAW_DATA_IMAGE_URI_RE = re.compile(
    r"data:image/[A-Za-z0-9.+-]+;base64,[A-Za-z0-9+/=]+",
    re.IGNORECASE,
)
_EXCESS_BLANK_LINES_RE = re.compile(r"\n{3,}")

# Strict concurrency = 1 to protect 2 vCPU / 4 GB RAM hosts from parallel MinerU memory spikes.
_MINERU_SUBPROCESS_LOCK = threading.Lock()


def strip_embedded_images(markdown: str) -> str:
    """Removes inline Base64 image payloads from Markdown/HTML while preserving text, headings, and tables."""
    if not markdown or "data:image/" not in markdown.lower():
        return markdown
    cleaned = _MD_DATA_IMAGE_RE.sub("", markdown)
    cleaned = _HTML_DATA_IMG_RE.sub("", cleaned)
    cleaned = _MD_REF_DATA_IMAGE_RE.sub("", cleaned)
    cleaned = _RAW_DATA_IMAGE_URI_RE.sub("", cleaned)
    return _EXCESS_BLANK_LINES_RE.sub("\n\n", cleaned)


def normalize_tier(raw_tier: str | None, *, fallback: str = DEFAULT_PARSER_TIER) -> str:
    candidate = (raw_tier or "").strip().lower()
    return candidate if candidate in TIER_RANK else fallback


def resolve_effective_tier(
    requested_tier: str | None,
    *,
    mime_type: str,
    default_tier: str = DEFAULT_PARSER_TIER,
    max_tier: str = DEFAULT_MAX_PARSER_TIER,
) -> str:
    """Computes the local tier honoring Office=flash and server hardware cap DOCUMENT_PARSER_MAX_TIER."""
    if mime_type in OFFICE_MIME_TYPES:
        return "flash"
    safe_max = normalize_tier(max_tier, fallback=DEFAULT_MAX_PARSER_TIER)
    safe_default = normalize_tier(default_tier, fallback=DEFAULT_PARSER_TIER)
    if TIER_RANK[safe_default] > TIER_RANK[safe_max]:
        safe_default = safe_max
    candidate = normalize_tier(requested_tier, fallback=safe_default)
    if TIER_RANK[candidate] > TIER_RANK[safe_max]:
        logger.warning(
            "Requested parser tier '%s' exceeds server hardware lock DOCUMENT_PARSER_MAX_TIER='%s'; clamping to '%s'.",
            candidate,
            safe_max,
            safe_max,
        )
        return safe_max
    return candidate


def build_mineru_env(
    *,
    mineru_home: str = DEFAULT_MINERU_HOME,
    model_source: str = "local",
    base_env: dict[str, str] | None = None,
) -> dict[str, str]:
    """Builds an isolated, local-only environment for the MinerU subprocess."""
    env = dict(os.environ if base_env is None else base_env)
    # Strip any remote MinerU credentials/URLs to prevent accidental remote parsing.
    for forbidden_key in ("MINERU_API_KEY", "MINERU_API_URL", "MINERU_REMOTE_URL"):
        env.pop(forbidden_key, None)

    clean_source = (model_source or "local").strip().lower()
    if clean_source not in {"local", "huggingface", "modelscope", "auto"}:
        clean_source = "local"

    home_root = Path(mineru_home or DEFAULT_MINERU_HOME)
    cache_root = home_root / ".cache"
    hf_home = cache_root / "huggingface"
    hf_xet_cache = hf_home / "xet"

    env.update(
        {
            "HOME": str(home_root),
            "XDG_CACHE_HOME": str(cache_root),
            "HF_HOME": str(hf_home),
            "HF_XET_CACHE": str(hf_xet_cache),
            "MINERU_HOME": str(home_root),
            "MINERU_MODEL_SOURCE": clean_source,
            "MINERU_MALLOC_TRIM": "1",
            "MINERU_MODEL_ONNX_DEVICE": "cpu",
            "MINERU_INTRA_OP_NUM_THREADS": "2",
            "MINERU_INTER_OP_NUM_THREADS": "1",
            "MINERU_TELEMETRY_DISABLED": "1",
            "MINERU_UPDATE_CHECK_ENABLED": "false",
        }
    )
    return env


def build_mineru_command(
    *,
    binary: str,
    input_path: str,
    output_path: str,
    tier: str,
    ocr_mode: str | None = None,
) -> list[str]:
    """Constructs a stateless local `mineru-kit parse` command (processes all pages, zero --remote)."""
    command = [
        binary,
        "parse",
        input_path,
        "-o",
        output_path,
        "--tier",
        tier,
        "--format",
        "markdown",
    ]
    if ocr_mode:
        command.extend(["--ocr-mode", ocr_mode])
    return command


def _is_missing_local_models_error(stderr: str, stdout: str) -> bool:
    combined = f"{stderr}\n{stdout}".lower()
    return any(marker in combined for marker in _MISSING_MODEL_MARKERS)


def _read_markdown_output(output_path: Path) -> str:
    if output_path.is_file():
        return output_path.read_text(encoding="utf-8", errors="replace")
    if output_path.is_dir():
        md_files = sorted(output_path.rglob("*.md"))
        if md_files:
            return md_files[0].read_text(encoding="utf-8", errors="replace")
    raise ExtractionError("MinerU completed without producing a Markdown output file.")


class MinerUConverter:
    supported_mime_types = set(MINERU_SUPPORTED_MIME_TYPES)

    def __init__(
        self,
        *,
        default_tier: str = DEFAULT_PARSER_TIER,
        max_tier: str = DEFAULT_MAX_PARSER_TIER,
        timeout_seconds: int = DEFAULT_MINERU_TIMEOUT_SECONDS,
        mineru_home: str = DEFAULT_MINERU_HOME,
        model_source: str = "local",
        binary: str = "mineru-kit",
        runner=subprocess.run,
    ) -> None:
        self._default_tier = normalize_tier(default_tier, fallback=DEFAULT_PARSER_TIER)
        self._max_tier = normalize_tier(max_tier, fallback=DEFAULT_MAX_PARSER_TIER)
        self._timeout_seconds = max(10, int(timeout_seconds))
        self._mineru_home = mineru_home or DEFAULT_MINERU_HOME
        self._model_source = model_source or "local"
        self._binary = binary
        self._runner = runner

    def _resolve_binary(self) -> str:
        if self._runner is not subprocess.run:
            return self._binary
        resolved = shutil.which(self._binary)
        if not resolved:
            raise ExtractionError(
                f"Local MinerU CLI '{self._binary}' is not installed in this container."
            )
        return resolved

    def _run_parse(
        self,
        *,
        binary: str,
        file_path: str,
        output_path: Path,
        tier: str,
        ocr_mode: str | None,
        env: dict[str, str],
    ) -> subprocess.CompletedProcess:
        command = build_mineru_command(
            binary=binary,
            input_path=file_path,
            output_path=str(output_path),
            tier=tier,
            ocr_mode=ocr_mode,
        )
        try:
            return self._runner(
                command,
                env=env,
                capture_output=True,
                text=True,
                timeout=self._timeout_seconds,
                check=False,
            )
        except subprocess.TimeoutExpired as exc:
            raise ExtractionError(
                f"Local document conversion timed out after {self._timeout_seconds}s (tier={tier})."
            ) from exc
        except OSError as exc:
            raise ExtractionError(f"Failed to launch local MinerU subprocess: {exc}") from exc

    def convert(self, file_path: str, mime_type: str, *, tier: str | None = None) -> str:
        if mime_type not in self.supported_mime_types:
            raise ExtractionError(f"Unsupported MIME type for MinerU converter: {mime_type}")

        source = Path(file_path)
        if not source.is_file():
            raise ExtractionError("Source document file does not exist.")
        if source.stat().st_size > MAX_DOCUMENT_BYTES:
            raise ExtractionError("Document exceeds the extraction size limit.")

        if mime_type in OFFICE_MIME_TYPES:
            _validate_zip_archive(file_path, "Office")

        effective_tier = resolve_effective_tier(
            tier,
            mime_type=mime_type,
            default_tier=self._default_tier,
            max_tier=self._max_tier,
        )
        # Office files use local DocVortex (--tier flash). For PDFs on flash, --ocr-mode txt
        # avoids requiring the 800 MB ONNX OCR pack so flash works immediately after deployment.
        ocr_mode = "txt" if (mime_type == PDF_MIME_TYPE and effective_tier == "flash") else None
        binary = self._resolve_binary()
        env = build_mineru_env(mineru_home=self._mineru_home, model_source=self._model_source)

        with _MINERU_SUBPROCESS_LOCK:
            with tempfile.TemporaryDirectory(prefix="krondocs-mineru-") as work_dir:
                output_path = Path(work_dir) / "converted.md"
                result = self._run_parse(
                    binary=binary,
                    file_path=file_path,
                    output_path=output_path,
                    tier=effective_tier,
                    ocr_mode=ocr_mode,
                    env=env,
                )

                if (
                    result.returncode != 0
                    and mime_type == PDF_MIME_TYPE
                    and effective_tier != "flash"
                    and _is_missing_local_models_error(result.stderr or "", result.stdout or "")
                ):
                    logger.warning(
                        "MinerU local models for tier '%s' are not ready under '%s'; "
                        "falling back safely to local 'flash' (--ocr-mode txt). "
                        "Download local ONNX models with: mineru-kit models download --tier basic "
                        "--small-backend onnx --source huggingface",
                        effective_tier,
                        self._mineru_home,
                    )
                    fallback_output = Path(work_dir) / "converted_flash.md"
                    result = self._run_parse(
                        binary=binary,
                        file_path=file_path,
                        output_path=fallback_output,
                        tier="flash",
                        ocr_mode="txt",
                        env=env,
                    )
                    output_path = fallback_output

                if result.returncode != 0:
                    err_snippet = (result.stderr or result.stdout or "").strip().splitlines()
                    detail = err_snippet[-1][:240] if err_snippet else f"exit code {result.returncode}"
                    raise ExtractionError(
                        f"Local MinerU conversion failed (tier={effective_tier}): {detail}"
                    )

                markdown = _read_markdown_output(output_path)

        raw_chars = len(markdown)
        sanitized_markdown = strip_embedded_images(markdown)
        normalized = normalize_text(sanitized_markdown)
        sanitized_chars = len(normalized)
        if sanitized_chars > MAX_EXTRACTED_CHARACTERS:
            logger.warning(
                "Converted document exceeded MAX_EXTRACTED_CHARACTERS=%d "
                "(tier=%s, raw_chars=%d, sanitized_chars=%d).",
                MAX_EXTRACTED_CHARACTERS,
                effective_tier,
                raw_chars,
                sanitized_chars,
            )
            raise ExtractionError("Document exceeds the extracted text limit.")
        return normalized
