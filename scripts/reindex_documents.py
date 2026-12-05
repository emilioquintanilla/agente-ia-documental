from pathlib import Path
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend" / "RagDocumentEmbeddingServices"))

from app.interfaces.workers.process_document_worker import run_reindex_cli


def main() -> None:
    raise SystemExit(run_reindex_cli())


if __name__ == "__main__":
    main()
