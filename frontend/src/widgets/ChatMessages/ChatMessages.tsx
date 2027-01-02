import type {
  Message as ChatMessage,
  Conversation,
  Source,
} from "@/entities/conversation/model/types.ts";
import { hasRealConversationMessages } from "@/entities/conversation/model/conversation.factory.ts";
import {
  QUICK_PROMPTS,
  type QuickPromptIcon,
  type QuickPromptItem,
} from "@/features/chat/config/quickPrompts.ts";
import { Message } from "@/features/chat/ui/Message.tsx";
import type { useExports } from "@/features/document-export/useExports.ts";
import { brandSymbolUrl } from "@/shared/components/Brand/Brand.tsx";
import {
  ClipboardList,
  FileText,
  ListChecks,
  Scale,
} from "@/shared/components/Icon";
import type { ReactNode, RefObject } from "react";

interface ChatMessagesProps {
  conversations?: Conversation[];
  greeting?: string;
  starterSubtitle?: string;
  quickPrompts?: readonly QuickPromptItem[];
  showStarterPills?: boolean;
  hasOlderMessages?: boolean;
  historyError?: string;
  historyLoading?: boolean;
  isBusy: boolean;
  messages: ChatMessage[];
  messagesRef: RefObject<HTMLElement | null>;
  onExportMessagePdf?: (message: ChatMessage, index: number) => void;
  onRegenerateMessage?: (message: ChatMessage, index: number) => void;
  onOpenSource?: (source: Source) => void;
  onLoadOlderMessages?: () => void;
  pdfExportState?: ReturnType<typeof useExports>;
  starterComposer?: ReactNode;
  syncError?: string;
  onPrompt?: (prompt: string) => void;
}

function renderQuickPromptIcon(icon: QuickPromptIcon) {
  switch (icon) {
    case "summary":
      return <FileText size={15} aria-hidden="true" />;
    case "obligations":
      return <ListChecks size={15} aria-hidden="true" />;
    case "steps":
      return <ClipboardList size={15} aria-hidden="true" />;
    case "compare":
      return <Scale size={15} aria-hidden="true" />;
  }
}

export function ChatMessages({
  greeting = "Buenos días",
  starterSubtitle,
  quickPrompts = QUICK_PROMPTS,
  showStarterPills = true,
  hasOlderMessages,
  historyError,
  historyLoading,
  isBusy,
  messages,
  messagesRef,
  onExportMessagePdf,
  onRegenerateMessage,
  onOpenSource,
  onLoadOlderMessages,
  pdfExportState,
  starterComposer,
  syncError,
  onPrompt,
}: ChatMessagesProps) {
  const isStarterState =
    !hasOlderMessages &&
    !hasRealConversationMessages({
      id: "check",
      title: "",
      updatedAt: 0,
      selectedDocuments: [],
      messages,
      historyBefore: null,
    });

  return (
    <section
      aria-label="Conversación documental"
      className="messages"
      ref={messagesRef}
    >
      {syncError && (
        <p className="message-export-status error" role="alert">
          No se pudo sincronizar el historial con el servidor.
        </p>
      )}
      {hasOlderMessages && (
        <div className="message-history-controls">
          <button
            type="button"
            disabled={historyLoading}
            onClick={onLoadOlderMessages}
          >
            {historyLoading
              ? "Cargando mensajes…"
              : "Cargar mensajes anteriores"}
          </button>
          {historyError && <p role="alert">{historyError}</p>}
        </div>
      )}
      {isStarterState && (
        <div className="blandskron-home-grid">
          <div className="starter-hero">
            <div className="chat-brand-symbol" aria-hidden="true">
              <img src={brandSymbolUrl} alt="" />
            </div>
            <h1>{greeting}</h1>
            <p className="starter-description">
              {starterSubtitle ||
                "Consulta tu biblioteca vigente o adjunta un archivo. Cada respuesta se respalda con citas verificables."}
            </p>
          </div>
          {starterComposer ? (
            <div className="starter-composer-slot">{starterComposer}</div>
          ) : null}
          {showStarterPills && quickPrompts.length > 0 && (
            <div
              className="starter-quick-pills"
              role="group"
              aria-label="Acciones rápidas"
            >
              {quickPrompts.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="starter-quick-pill"
                  title={item.description}
                  onClick={() => onPrompt?.(item.prompt)}
                >
                  {renderQuickPromptIcon(item.icon)}
                  <span>{item.title}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      {!isStarterState &&
        messages.map((message, index) => {
          const messageKey = message.id || `local-${index}`;
          return (
            <Message
              key={`${message.role}-${messageKey}`}
              message={message}
              onExportPdf={
                onExportMessagePdf
                  ? () => onExportMessagePdf(message, index)
                  : undefined
              }
              onRegenerate={
                onRegenerateMessage && message.role === "assistant" && !isBusy
                  ? () => onRegenerateMessage(message, index)
                  : undefined
              }
              onOpenSource={onOpenSource}
              isExportingPdf={pdfExportState?.messageKey === messageKey}
              exportDisabled={Boolean(pdfExportState?.busyKey)}
            />
          );
        })}

      {!isStarterState &&
        (pdfExportState?.error || pdfExportState?.success) && (
          <div
            role={pdfExportState.error ? "alert" : "status"}
            className={`message-export-status ${pdfExportState.error ? "error" : "success"}`}
          >
            {pdfExportState.error || pdfExportState.success}
          </div>
        )}

      {isBusy && (
        <article className="message assistant">
          <div className="avatar" aria-hidden="true">
            <img src={brandSymbolUrl} alt="" />
          </div>
          <div className="bubble typing chat-thinking" role="status">
            <span className="chat-thinking-dot" aria-hidden="true" />
            <span className="chat-thinking-label">
              Buscando en tus documentos…
            </span>
          </div>
        </article>
      )}
    </section>
  );
}
