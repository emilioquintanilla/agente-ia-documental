import type {
  Message as ChatMessage,
  Source,
} from "@/entities/conversation/model/types.ts";
import { Badge } from "@/shared/components/Badge/Badge.tsx";
import { brandSymbolUrl } from "@/shared/components/Brand/Brand.tsx";
import {
  BookOpen,
  Check,
  Copy,
  FileDown,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
} from "@/shared/components/Icon";
import { useEffect, useRef, useState } from "react";

import { SafeMarkdown } from "./SafeMarkdown";
import { SourceExcerptModal } from "./SourceExcerptModal";
import { SourceList } from "./SourceList";

export function Message({
  isExportingPdf = false,
  exportDisabled = false,
  message,
  onExportPdf,
  onRegenerate,
  onOpenSource,
}: {
  isExportingPdf?: boolean;
  exportDisabled?: boolean;
  message: ChatMessage;
  onExportPdf?: () => void;
  onRegenerate?: () => void;
  onOpenSource?: (source: Source) => void;
}) {
  const isAssistant = message.role === "assistant";
  const [activeSourceIndex, setActiveSourceIndex] = useState<number | null>(
    null,
  );
  const [editorialReading, setEditorialReading] = useState(false);
  const [copied, setCopied] = useState(false);
  const copyTimerRef = useRef<number | null>(null);
  const sources = message.sources || [];
  const sourceCount = sources.length;

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  async function handleCopyMessage() {
    const text = (message.content || "").trim();
    if (!text || typeof navigator === "undefined" || !navigator.clipboard) {
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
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
    <article className={`message ${message.role}`}>
      {isAssistant && (
        <div className="avatar" aria-hidden="true">
          <img src={brandSymbolUrl} alt="" />
        </div>
      )}
      <div className="bubble">
        {isAssistant && (
          <div className="message-meta-row">
            <div className="message-meta">KronDocs</div>
            <Badge
              variant="ai"
              icon={<Sparkles size={11} aria-hidden="true" />}
            >
              IA Documental
            </Badge>
            {sourceCount > 0 && (
              <Badge
                variant="verified"
                icon={<ShieldCheck size={11} aria-hidden="true" />}
              >
                {sourceCount} {sourceCount === 1 ? "fuente" : "fuentes"}
              </Badge>
            )}
          </div>
        )}
        <div
          className={`message-text ${isAssistant && editorialReading ? "reading-mode-serif" : ""}`.trim()}
        >
          {isAssistant ? (
            <SafeMarkdown
              content={message.content}
              sourceCount={sourceCount}
              sources={sources}
              onCitationClick={(index) => setActiveSourceIndex(index)}
            />
          ) : (
            message.content
          )}
        </div>
        {isAssistant && (
          <div className="message-actions">
            <button
              className={`message-export-button ${copied ? "is-copied" : ""}`.trim()}
              type="button"
              onClick={handleCopyMessage}
              aria-label={
                copied
                  ? "Respuesta copiada al portapapeles"
                  : "Copiar respuesta"
              }
              title="Copiar respuesta"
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
              {copied ? "Copiado" : "Copiar"}
            </button>
            <button
              className={`message-export-button ${editorialReading ? "is-active" : ""}`.trim()}
              type="button"
              aria-pressed={editorialReading}
              onClick={() => setEditorialReading((prev) => !prev)}
              title="Alternar tipografía editorial de lectura extensa"
            >
              <BookOpen size={15} aria-hidden="true" />
              Lectura
            </button>
            {onRegenerate && (
              <button
                className="message-export-button"
                type="button"
                onClick={onRegenerate}
                title="Regenerar esta respuesta"
              >
                <RefreshCw size={15} aria-hidden="true" />
                Regenerar
              </button>
            )}
            {onExportPdf && (
              <button
                className="message-export-button"
                type="button"
                onClick={onExportPdf}
                disabled={isExportingPdf || exportDisabled}
                title="Exportar respuesta como PDF"
              >
                {isExportingPdf ? (
                  <Loader2 size={15} aria-hidden="true" />
                ) : (
                  <FileDown size={15} aria-hidden="true" />
                )}
                PDF
              </button>
            )}
          </div>
        )}
        <SourceList
          sources={sources}
          activeSourceIndex={activeSourceIndex}
          onSelectSource={setActiveSourceIndex}
        />
        <SourceExcerptModal
          sources={sources}
          activeIndex={activeSourceIndex}
          onClose={() => setActiveSourceIndex(null)}
          onSelectIndex={(index) => setActiveSourceIndex(index)}
          onOpenSource={
            onOpenSource
              ? (src) => {
                  setActiveSourceIndex(null);
                  onOpenSource(src);
                }
              : undefined
          }
        />
      </div>
    </article>
  );
}
