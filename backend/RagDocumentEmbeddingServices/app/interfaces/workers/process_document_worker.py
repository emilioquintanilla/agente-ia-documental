import argparse
import gc
import logging

from sqlalchemy import text
from sqlalchemy.orm import Session

from app.application.documents.use_cases.ingest_existing_document import IngestExistingDocument
from app.config.logging import configure_logging
from app.config.settings import Settings, get_settings
from app.infrastructure.database.connection import Database
from app.infrastructure.database.repositories.document_reader_pg import DocumentReaderPg

logger = logging.getLogger(__name__)


def build_document_worker(session: Session, settings: Settings) -> IngestExistingDocument:
    from app.interfaces.api.v1.dependencies import build_ingest_existing_document

    return build_ingest_existing_document(session, settings)


def claim_next_pending_document(session: Session) -> str | None:
    """Atomically claims one PENDING document using PostgreSQL FOR UPDATE SKIP LOCKED (EVO-009)."""
    row = session.execute(
        text(
            """
            WITH next_doc AS (
                SELECT document_id
                FROM public.documents
                WHERE status = 'PENDING'
                ORDER BY created_at ASC
                FOR UPDATE SKIP LOCKED
                LIMIT 1
            )
            UPDATE public.documents d
            SET status = 'PROCESSING',
                updated_at = NOW()
            FROM next_doc
            WHERE d.document_id = next_doc.document_id
            RETURNING d.document_id
            """
        )
    ).mappings().first()
    session.commit()
    return str(row["document_id"]) if row is not None else None


def process_document(document_id: str, session: Session, settings: Settings) -> None:
    logger.info("Worker received document %s", document_id)
    build_document_worker(session, settings).execute(document_id)


def process_next_pending_document(session: Session, settings: Settings) -> str | None:
    """Claims and processes the next queued PENDING document; returns document_id or None."""
    document_id = claim_next_pending_document(session)
    if document_id is None:
        return None
    process_document(document_id, session, settings)
    return document_id


def reindex_documents_sequentially(
    database: Database,
    settings: Settings,
    *,
    document_id: str | None = None,
    include_pending: bool = False,
    include_processed: bool = False,
    limit: int = 500,
) -> tuple[int, int]:
    """Re-indexes documents strictly one by one using atomic indexing transactions (safe for 4 GB RAM)."""
    targets: list[tuple[str, str]] = []
    with database.session() as session:
        reader = DocumentReaderPg(session)
        if document_id:
            doc = reader.get_by_id(document_id)
            targets.append((document_id, doc.filename if doc else document_id))
        else:
            seen: set[str] = set()
            if include_pending:
                for doc in reader.get_pending_documents(limit):
                    if doc.document_id not in seen:
                        seen.add(doc.document_id)
                        targets.append((doc.document_id, doc.filename))
            if include_processed:
                for doc in reader.get_processed_documents(limit):
                    if doc.document_id not in seen:
                        seen.add(doc.document_id)
                        targets.append((doc.document_id, doc.filename))

    total = len(targets)
    if total == 0:
        logger.info("No hay documentos elegibles para reindexar.")
        return 0, 0

    succeeded = 0
    failed = 0
    for idx, (doc_id, filename) in enumerate(targets, start=1):
        logger.info("[%d/%d] Reindexando %s (%s)...", idx, total, filename, doc_id)
        try:
            with database.session() as doc_session:
                # Atomic replace inside indexing_transaction: if extraction/embedding fails, previous index stays intact.
                process_document(doc_id, doc_session, settings)
            succeeded += 1
            logger.info("[%d/%d] Reindexado OK: %s", idx, total, filename)
        except Exception:
            failed += 1
            logger.exception(
                "[%d/%d] Error reindexando %s (%s); se conserva su índice previo.",
                idx,
                total,
                filename,
                doc_id,
            )
        finally:
            gc.collect()
    return succeeded, failed


def run_reindex_cli(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(
        description="Reindex one document, pending documents (--all), or already processed documents (--processed) sequentially.",
    )
    parser.add_argument("--document-id", help="Reindex a single document ID atomically.")
    parser.add_argument("--all", action="store_true", help="Reindex PENDING and REINDEX_REQUIRED documents.")
    parser.add_argument(
        "--processed",
        action="store_true",
        help="Reindex already PROCESSED documents sequentially and atomically (safe for low-RAM servers).",
    )
    parser.add_argument("--limit", type=int, default=500, help="Maximum documents per category (default: 500).")
    args = parser.parse_args(argv)

    if not args.document_id and not args.all and not args.processed:
        parser.error("Use --document-id, --all, or --processed")

    settings = get_settings()
    configure_logging(settings.log_level)
    database = Database(settings.database_url)
    database.open()
    try:
        succeeded, failed = reindex_documents_sequentially(
            database,
            settings,
            document_id=args.document_id,
            include_pending=args.all,
            include_processed=args.processed,
            limit=max(1, args.limit),
        )
        print(f"Reindexación completada: {succeeded} OK, {failed} con error.")
        return 1 if failed > 0 and succeeded == 0 else 0
    finally:
        database.close()


if __name__ == "__main__":
    raise SystemExit(run_reindex_cli())
