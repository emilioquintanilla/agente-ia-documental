"""Adapter allowing legacy DocumentContentExtractor implementations to satisfy DocumentConverter."""

from __future__ import annotations

from app.application.documents.ports.content_extractor import DocumentContentExtractor


class LegacyExtractorConverter:
    def __init__(self, extractor: DocumentContentExtractor) -> None:
        self._extractor = extractor
        self.supported_mime_types = set(extractor.supported_mime_types)

    def convert(self, file_path: str, mime_type: str, *, tier: str | None = None) -> str:
        return self._extractor.extract(file_path)
