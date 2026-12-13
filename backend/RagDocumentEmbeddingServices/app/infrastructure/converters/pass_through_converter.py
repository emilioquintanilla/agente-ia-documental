"""Zero-overhead pass-through converter for plain text, Markdown, and CSV files."""

from __future__ import annotations

from app.infrastructure.extractors.markdown_normalizer import MarkdownNormalizerExtractor
from app.infrastructure.extractors.plain_text_extractor import PlainTextExtractor


class PassThroughConverter:
    supported_mime_types = {"text/markdown", "text/plain", "text/csv"}

    def __init__(self) -> None:
        self._markdown = MarkdownNormalizerExtractor()
        self._plain_text = PlainTextExtractor()

    def convert(self, file_path: str, mime_type: str, *, tier: str | None = None) -> str:
        if mime_type == "text/markdown":
            return self._markdown.extract(file_path)
        return self._plain_text.extract(file_path)
