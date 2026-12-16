import type { Source } from "@/entities/conversation/model/types.ts";
import { FileText, ShieldCheck } from "@/shared/components/Icon";

import {
  extractSourcePage,
  extractSourceSection,
  formatSourceRelevance,
} from "./SourceExcerptModal";

export function SourceList({
  sources,
  activeSourceIndex = null,
  onSelectSource,
}: {
  sources?: Source[];
  activeSourceIndex?: number | null;
  onSelectSource?: (index: number | null) => void;
}) {
  if (!sources?.length) return null;

  return (
    <div className="sources">
      <div className="sources-title">
        <ShieldCheck size={14} aria-hidden="true" />
        <span>Fuentes verificadas ({sources.length})</span>
      </div>
      <div
        className="source-badges"
        role="group"
        aria-label="Citas verificables"
      >
        {sources.map((source, index) => {
          const isActive = activeSourceIndex === index;
          const title =
            source.filename ||
            source.documentId ||
            source.document_id ||
            `Fuente ${index + 1}`;
          const page = extractSourcePage(source);
          const section = extractSourceSection(source);
          const relevance = formatSourceRelevance(source.score);

          return (
            <button
              key={`${source.chunkId || source.chunk_id || "src"}-${index}`}
              type="button"
              className={`source-badge ${isActive ? "active-source" : ""}`.trim()}
              aria-pressed={isActive}
              onClick={() => onSelectSource?.(index)}
            >
              <span className="source-badge-index">[{index + 1}]</span>
              <FileText
                size={13}
                className="source-badge-icon"
                aria-hidden="true"
              />
              <span className="source-badge-title">{title}</span>
              {page !== null && (
                <span className="source-badge-meta">Pág. {page}</span>
              )}
              {section !== null && (
                <span
                  className="source-badge-meta source-badge-meta--section"
                  title={section}
                >
                  {section}
                </span>
              )}
              {relevance !== null && (
                <strong className="source-badge-score">{relevance}</strong>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}
