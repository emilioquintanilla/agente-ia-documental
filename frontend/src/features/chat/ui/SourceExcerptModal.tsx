import type { Source } from "@/entities/conversation/model/types.ts";
import {
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  ExternalLink,
  FileText,
  ShieldCheck,
  X,
} from "@/shared/components/Icon";
import { useEffect, useRef, useState } from "react";

export function extractSourcePage(source: Source): number | null {
  const raw = source.page ?? source.pageNumber ?? source.page_number;
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 1) {
    return raw;
  }
  return null;
}

export function extractSourceSection(source: Source): string | null {
  const raw = source.section;
  if (typeof raw === "string" && raw.trim().length > 0) {
    return raw.trim();
  }
  return null;
}

export function extractSourceChunkIndex(source: Source): number | null {
  const raw = source.chunkIndex ?? source.chunk_index;
  if (typeof raw === "number" && Number.isInteger(raw) && raw >= 0) {
    return raw;
  }
  return null;
}

export function formatSourceRelevance(score: unknown): string | null {
  const value = Number(score);
  if (!Number.isFinite(value) || value <= 0) return null;
  if (value <= 1) {
    return `${Math.round(value * 100)} %`;
  }
  return value.toFixed(3);
}

export function SourceExcerptModal({
  sources,
  activeIndex,
  onClose,
  onSelectIndex,
  onOpenSource,
}: {
  sources: Source[];
  activeIndex: number | null;
  onClose: () => void;
  onSelectIndex: (index: number) => void;
  onOpenSource?: (source: Source) => void;
}) {
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const [copied, setCopied] = useState(false);

  const isOpen =
    activeIndex !== null && activeIndex >= 0 && activeIndex < sources.length;
  const source = isOpen ? sources[activeIndex] : null;

  useEffect(() => {
    setCopied(false);
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
  }, [activeIndex]);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    closeButtonRef.current?.focus();

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      } else if (
        event.key === "ArrowLeft" &&
        activeIndex !== null &&
        activeIndex > 0
      ) {
        onSelectIndex(activeIndex - 1);
      } else if (
        event.key === "ArrowRight" &&
        activeIndex !== null &&
        activeIndex < sources.length - 1
      ) {
        onSelectIndex(activeIndex + 1);
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [isOpen, activeIndex, sources.length, onClose, onSelectIndex]);

  if (!isOpen || !source || activeIndex === null) return null;

  const title =
    source.filename ||
    source.documentId ||
    source.document_id ||
    `Fuente ${activeIndex + 1}`;
  const page = extractSourcePage(source);
  const section = extractSourceSection(source);
  const chunkIndex = extractSourceChunkIndex(source);
  const relevance = formatSourceRelevance(source.score);
  const excerpt = (source.content || source.snippet || "").trim();

  async function handleCopy() {
    if (!excerpt || typeof navigator === "undefined" || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(excerpt);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        setCopied(false);
        copyTimerRef.current = null;
      }, 2000);
    } catch {
      setCopied(false);
    }
  }

  return (
    <div
      className="source-drawer-backdrop"
      role="presentation"
      onClick={(event) => {
        if (event.target === event.currentTarget) {
          onClose();
        }
      }}
    >
      <aside
        className="source-drawer"
        role="dialog"
        aria-modal="true"
        aria-labelledby="source-drawer-title"
      >
        <header className="source-drawer-header">
          <div className="source-drawer-eyebrow">
            <ShieldCheck size={14} aria-hidden="true" />
            <span>
              Fuente [{activeIndex + 1}] de {sources.length}
            </span>
          </div>
          <button
            ref={closeButtonRef}
            type="button"
            className="source-drawer-close"
            onClick={onClose}
            aria-label="Cerrar vista de fragmento"
          >
            <X size={18} aria-hidden="true" />
          </button>
        </header>

        <div className="source-drawer-doc">
          <FileText
            size={18}
            className="source-drawer-doc-icon"
            aria-hidden="true"
          />
          <h2 id="source-drawer-title">{title}</h2>
        </div>

        {(page !== null ||
          section !== null ||
          chunkIndex !== null ||
          relevance !== null) && (
          <div className="source-drawer-meta" aria-label="Metadatos de la cita">
            {page !== null && (
              <span className="source-meta-pill">Pág. {page}</span>
            )}
            {section !== null && (
              <span className="source-meta-pill">{section}</span>
            )}
            {chunkIndex !== null && (
              <span className="source-meta-pill">
                Fragmento #{chunkIndex + 1}
              </span>
            )}
            {relevance !== null && (
              <span className="source-meta-pill source-meta-pill--score">
                Relevancia {relevance}
              </span>
            )}
          </div>
        )}

        <div className="source-drawer-body">
          <p className="source-drawer-label">
            Extracto textual exacto utilizado
          </p>
          <blockquote className="source-drawer-excerpt">
            {excerpt || "No hay extracto textual disponible para esta cita."}
          </blockquote>
        </div>

        <footer className="source-drawer-footer">
          <div className="source-drawer-nav">
            {sources.length > 1 && (
              <>
                <button
                  type="button"
                  className="source-drawer-btn"
                  onClick={() => onSelectIndex(activeIndex - 1)}
                  disabled={activeIndex <= 0}
                  aria-label="Fuente anterior"
                >
                  <ChevronLeft size={15} aria-hidden="true" />
                  Anterior
                </button>
                <button
                  type="button"
                  className="source-drawer-btn"
                  onClick={() => onSelectIndex(activeIndex + 1)}
                  disabled={activeIndex >= sources.length - 1}
                  aria-label="Siguiente fuente"
                >
                  Siguiente
                  <ChevronRight size={15} aria-hidden="true" />
                </button>
              </>
            )}
          </div>

          <div className="source-drawer-actions">
            {excerpt && (
              <button
                type="button"
                className={`source-drawer-btn ${copied ? "is-copied" : ""}`.trim()}
                onClick={handleCopy}
                aria-label={
                  copied
                    ? "Extracto copiado al portapapeles"
                    : "Copiar extracto"
                }
              >
                {copied ? (
                  <Check
                    size={15}
                    className="copy-success-icon"
                    aria-hidden="true"
                  />
                ) : (
                  <Copy size={15} aria-hidden="true" />
                )}
                {copied ? "Copiado" : "Copiar extracto"}
              </button>
            )}
            {onOpenSource && (
              <button
                type="button"
                className="source-drawer-btn source-drawer-btn--primary"
                onClick={() => onOpenSource(source)}
              >
                <ExternalLink size={15} aria-hidden="true" />
                {page !== null ? `Abrir en página ${page}` : "Ver documento"}
              </button>
            )}
          </div>
        </footer>
      </aside>
    </div>
  );
}
