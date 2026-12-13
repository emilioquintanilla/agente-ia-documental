from typing import Protocol


class DocumentConverter(Protocol):
    supported_mime_types: set[str]

    def convert(self, file_path: str, mime_type: str, *, tier: str | None = None) -> str:
        ...
