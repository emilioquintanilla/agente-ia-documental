from contextlib import contextmanager
from types import SimpleNamespace

from app.domain.documents import Document, DocumentStatus
from app.interfaces.workers import process_document_worker as worker


class _FakeDatabase:
    def __init__(self) -> None:
        self.sessions_opened = 0

    @contextmanager
    def session(self):
        self.sessions_opened += 1
        yield f"session-{self.sessions_opened}"


def _doc(doc_id: str, filename: str, status: DocumentStatus = DocumentStatus.PROCESSED) -> Document:
    return Document(
        document_id=doc_id,
        filename=filename,
        storage_path=f"uploads/{filename}",
        mime_type="text/markdown",
        status=status,
        metadata={},
    )


def test_reindex_documents_sequentially_processes_one_by_one_and_isolates_failures(monkeypatch):
    docs = [
        _doc("doc-1", "documento_a.md"),
        _doc("doc-2", "corrupto.pdf"),
        _doc("doc-3", "manual_b.md"),
    ]

    class _FakeReader:
        def __init__(self, session) -> None:
            self.session = session

        def get_processed_documents(self, limit: int):
            return docs[:limit]

        def get_pending_documents(self, limit: int):
            return []

    processed_calls: list[tuple[str, str]] = []

    def _fake_process_document(document_id: str, session, settings) -> None:
        processed_calls.append((document_id, str(session)))
        if document_id == "doc-2":
            raise RuntimeError("Simulated extraction failure")

    monkeypatch.setattr(worker, "DocumentReaderPg", _FakeReader)
    monkeypatch.setattr(worker, "process_document", _fake_process_document)

    db = _FakeDatabase()
    succeeded, failed = worker.reindex_documents_sequentially(
        db,
        SimpleNamespace(),
        include_processed=True,
        limit=100,
    )

    assert succeeded == 2
    assert failed == 1
    # Strict sequential order, with an isolated session per document (1 listing session + 3 per-doc sessions).
    assert [doc_id for doc_id, _ in processed_calls] == ["doc-1", "doc-2", "doc-3"]
    assert db.sessions_opened == 4
