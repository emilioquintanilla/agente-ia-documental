import type { PageProps } from "@/app/router/useAppRouter.ts";
import type { Message } from "@/entities/conversation/model/types.ts";
import {
  formatLifecycleLabel,
  formatVersionBadge,
  isNonActiveLifecycle,
  lifecycleBadgeClass,
} from "@/entities/document/lib/lifecycle.ts";
import { useSidebarState } from "@/shared/hooks/useSidebarState.ts";
import {
  AlertTriangle,
  FileDown,
  Layers,
  MessageSquare,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";

import { useAuthContext } from "@/app/providers/AuthProvider.tsx";
import { appRoutes } from "@/app/router/routes.ts";
import { AgentHistoryList } from "@/features/agents/components/AgentHistoryList.tsx";
import { AgentModeSelector } from "@/features/agents/components/AgentModeSelector.tsx";
import { AgentRunPanel } from "@/features/agents/components/AgentRunPanel.tsx";
import { useAgentExecution } from "@/features/agents/hooks/useAgentExecution.ts";
import { useChat } from "@/features/chat/hooks/useChat.ts";
import { useConversations } from "@/features/conversations/hooks/useConversations.ts";
import { ExportHistory } from "@/features/document-export/ExportHistory.tsx";
import { useExports } from "@/features/document-export/useExports.ts";
import { useDocumentUpload } from "@/features/documents/hooks/useDocumentUpload.ts";
import { useTransfers } from "@/features/transfers/hooks/useTransfers.ts";
import { TransferModal } from "@/shared/components/TransferModal/TransferModal.tsx";
import { TransferWarning } from "@/shared/components/TransferModal/TransferWarning.tsx";
import { useScrollToBottom } from "@/shared/hooks/useScrollToBottom.ts";
import { AppShell } from "@/shared/layouts/AppShell.tsx";
import { ChatComposer } from "@/widgets/ChatComposer/ChatComposer.tsx";
import { ChatMessages } from "@/widgets/ChatMessages/ChatMessages.tsx";
import { Sidebar } from "@/widgets/Sidebar/Sidebar.tsx";

export function ChatPage({ onNavigate }: PageProps) {
  const {
    agentClient,
    chatClient,
    conversationClient,
    currentUser,
    documentClient,
    documentExportClient,
    documentSearchClient,
    documentTransferClient,
    logout,
    storageScope,
  } = useAuthContext();
  const [sidebarOpen, setSidebarOpen] = useSidebarState();
  const [transfersOpen, setTransfersOpen] = useState(false);
  const [exportsOpen, setExportsOpen] = useState(false);
  const {
    agentCapabilities,
    agentTemplates,
    selectedTemplateId,
    setSelectedTemplateId,
    agentRuns,
    agentQuota,
    executionMode,
    setExecutionMode,
    activeAgentRun,
    agentAnalysis,
    agentAuditEvents,
    agentBusy,
    agentError,
    startRun,
    handleAgentCancel,
    handleAgentDecision,
    handleAgentExport,
    handleAgentAnalyze,
    handleAgentExportPdf,
    handleAgentRetry,
    selectRun,
    dismissRun,
  } = useAgentExecution(agentClient);

  const transfers = useTransfers(documentTransferClient);
  const conversationsState = useConversations(
    storageScope,
    conversationClient,
    documentSearchClient,
  );
  const {
    activeConversation,
    conversations,
    setActiveId,
    addMessage,
    createNewConversation,
    deleteConversation,
    historyError,
    historyLoading,
    loadOlderMessages,
    setSelectedDocuments,
    syncError,
  } = conversationsState;

  const documentUpload = useDocumentUpload();
  const chat = useChat({
    chatClient,
    documentClient,
    activeConversation,
    addMessage,
    setSelectedDocuments,
    selectedFile: documentUpload.selectedFile,
    clearSelectedFile: documentUpload.clearSelectedFile,
    transfers,
  });

  const isStarterState =
    !activeConversation?.historyBefore &&
    (!activeConversation?.messages?.length ||
      (activeConversation.messages.length === 1 &&
        activeConversation.messages[0]?.role === "assistant" &&
        (activeConversation.messages[0].content?.startsWith("Soy KronDocs.") ||
          activeConversation.messages[0].content?.startsWith(
            "Soy Blandskron Documental.",
          ))));
  const latestMessage = activeConversation?.messages?.at(-1);
  const messagesRef = useScrollToBottom({
    conversationId: activeConversation.id,
    message: latestMessage,
    busy: chat.isBusy,
    enabled: !isStarterState,
  });

  useEffect(() => {
    function openTransfers() {
      setTransfersOpen(true);
    }

    window.addEventListener("blandskron:open-transfers", openTransfers);
    return () =>
      window.removeEventListener("blandskron:open-transfers", openTransfers);
  }, []);

  async function handleNewConversation() {
    await createNewConversation();
    chat.resetComposer();
  }

  function handleLogout() {
    chat.resetComposer();
    logout();
  }

  const pdfExports = useExports(
    documentExportClient,
    JSON.stringify([storageScope, activeConversation?.id]),
  );
  useEffect(() => {
    setExportsOpen(false);
  }, [pdfExports.controller]);
  function closeExports() {
    pdfExports.controller.cancelPending();
    setExportsOpen(false);
  }
  function handleExportMessagePdf(message: Message, index: number) {
    if (
      !message?.content ||
      message.role !== "assistant" ||
      !activeConversation
    )
      return;
    const question = [...(activeConversation.messages || [])]
      .slice(0, index)
      .reverse()
      .find((item) => item.role === "user");
    return pdfExports.controller.exportMessage(message.id || `local-${index}`, {
      conversationId: activeConversation.id,
      messageId: message.id,
      title: activeConversation.title || "Respuesta documental",
      question: question?.content || "",
      answer: message.content,
      sources: message.sources || [],
      metadata: { exported_from: "chat", source_message_index: index },
    });
  }

  async function handleComposerSubmit() {
    if (executionMode === "chat" || !agentCapabilities?.agents_enabled) {
      return chat.submit();
    }
    const selectedDocumentIds = (
      activeConversation?.selectedDocuments || []
    ).map((doc) => doc.documentId);
    await startRun({
      goal: chat.question,
      selectedDocumentIds,
      onSuccess: () => chat.setQuestion(""),
    });
  }

  return (
    <AppShell
      sidebarOpen={sidebarOpen}
      onSidebarChange={setSidebarOpen}
      sidebar={
        <Sidebar
          collapsed={!sidebarOpen}
          conversations={conversations}
          activeConversation={activeConversation}
          onClose={() => setSidebarOpen(false)}
          onOpen={() => setSidebarOpen(true)}
          onCreateConversation={handleNewConversation}
          onDeleteConversation={deleteConversation}
          onLogout={handleLogout}
          onNavigate={onNavigate}
          onSelectConversation={setActiveId}
          activeRoute={appRoutes.chat}
          user={currentUser}
        />
      }
    >
      <ExportHistory
        isOpen={exportsOpen}
        onClose={closeExports}
        exports={pdfExports}
      />
      <main
        id="main-content"
        tabIndex={-1}
        className={`chat blandskron-screen ${isStarterState ? "starter-state" : ""}`.trim()}
      >
        <header className="chat-local-header">
          <div className="chat-header-title">
            <MessageSquare size={17} aria-hidden="true" />
            <span>
              {isStarterState
                ? "Chat documental"
                : activeConversation?.title || "Conversación"}
            </span>
          </div>
          <button
            type="button"
            className="export-history-trigger"
            onClick={() => {
              setExportsOpen(true);
              pdfExports.controller.refresh();
            }}
          >
            <FileDown size={16} aria-hidden="true" />
            Mis PDFs
          </button>
          <AgentModeSelector
            mode={executionMode}
            capabilities={agentCapabilities}
            templates={agentTemplates}
            selectedTemplateId={selectedTemplateId}
            onModeChange={setExecutionMode}
            onTemplateChange={setSelectedTemplateId}
          />
          <div className="chat-scope-bar">
            {activeConversation?.selectedDocuments?.length > 0 ? (
              <>
                <span className="chat-scope-label">
                  <Layers size={13} aria-hidden="true" />
                  <span>
                    Buscando en ({activeConversation.selectedDocuments.length}):
                  </span>
                </span>
                <div className="chat-scope-chips" role="list">
                  {activeConversation.selectedDocuments.map((doc) => (
                    <span
                      key={doc.documentId}
                      className={`selected-documents-chip ${isNonActiveLifecycle(doc.lifecycleStatus) ? "is-non-active" : ""}`.trim()}
                      role="listitem"
                      title={`${doc.filename} (${formatVersionBadge(doc.versionNumber, doc.lifecycleStatus)})`}
                    >
                      <span className="selected-documents-chip-name">
                        {doc.filename}
                      </span>
                      <span
                        className={`selected-documents-chip-version ${lifecycleBadgeClass(doc.lifecycleStatus)}`}
                      >
                        {formatVersionBadge(
                          doc.versionNumber,
                          doc.lifecycleStatus,
                        )}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          setSelectedDocuments(
                            activeConversation.selectedDocuments.filter(
                              (item) => item.documentId !== doc.documentId,
                            ),
                          )
                        }
                        aria-label={`Quitar ${doc.filename} del chat`}
                      >
                        <X size={13} aria-hidden="true" />
                      </button>
                    </span>
                  ))}
                </div>
                <button
                  type="button"
                  className="chat-scope-reset-btn"
                  onClick={() => setSelectedDocuments([])}
                >
                  Todos los documentos
                </button>
              </>
            ) : (
              <span className="chat-scope-pill chat-scope-pill--all">
                <Layers size={13} aria-hidden="true" />
                <span>Buscando en: Todos los documentos vigentes</span>
              </span>
            )}
          </div>
          {activeConversation?.selectedDocuments?.some((doc) =>
            isNonActiveLifecycle(doc.lifecycleStatus),
          ) ? (
            <div className="chat-lifecycle-warning" role="status">
              <AlertTriangle size={14} aria-hidden="true" />
              <span>
                Estás consultando documentos no vigentes (
                {activeConversation.selectedDocuments
                  .filter((doc) => isNonActiveLifecycle(doc.lifecycleStatus))
                  .map(
                    (doc) =>
                      `${doc.filename} · ${formatLifecycleLabel(doc.lifecycleStatus)}`,
                  )
                  .join(", ")}
                ) para revisión o auditoría. En modo «Todos los documentos» el
                chat consulta únicamente versiones vigentes.
              </span>
            </div>
          ) : null}
        </header>

        <ChatMessages
          onPrompt={chat.setQuestion}
          conversations={conversations}
          messages={activeConversation?.messages || []}
          hasOlderMessages={Boolean(activeConversation?.historyBefore)}
          historyError={historyError}
          historyLoading={historyLoading}
          onLoadOlderMessages={loadOlderMessages}
          onExportMessagePdf={handleExportMessagePdf}
          pdfExportState={pdfExports}
          isBusy={chat.isBusy}
          syncError={syncError}
          messagesRef={messagesRef}
        />
        {pdfExports.busyKey && (
          <button type="button" onClick={pdfExports.controller.cancelPending}>
            Cancelar PDF
          </button>
        )}

        {agentCapabilities?.agents_enabled && (
          <AgentHistoryList
            runs={agentRuns}
            activeRunId={activeAgentRun?.run_id ?? null}
            onSelectRun={selectRun}
          />
        )}

        <AgentRunPanel
          run={activeAgentRun}
          quota={agentQuota}
          analysis={agentAnalysis}
          auditEvents={agentAuditEvents}
          busy={agentBusy}
          error={agentError}
          onCancel={handleAgentCancel}
          onRetry={handleAgentRetry}
          onExport={handleAgentExport}
          onExportPdf={handleAgentExportPdf}
          onAnalyze={handleAgentAnalyze}
          onDecision={handleAgentDecision}
          onDismiss={dismissRun}
        />

        <ChatComposer
          fileInputRef={documentUpload.fileInputRef}
          isBusy={chat.isBusy || agentBusy}
          onClearFile={documentUpload.clearSelectedFile}
          onFileChange={documentUpload.handleFileChange}
          onOpenFilePicker={documentUpload.openFilePicker}
          onQuestionChange={chat.setQuestion}
          onSubmit={handleComposerSubmit}
          onUploadOnly={chat.uploadOnly}
          question={chat.question}
          selectedFile={documentUpload.selectedFile}
          isStarterState={isStarterState}
          onDictate={(transcript) =>
            chat.setQuestion((prev) => prev + (prev ? " " : "") + transcript)
          }
        />

        <TransferWarning
          warning={transfers.warning}
          onDismiss={transfers.dismissWarning}
        />
        <TransferModal
          error={transfers.error}
          isClearing={transfers.isClearing}
          hasMore={transfers.hasMore}
          onLoadMore={transfers.loadMore}
          onRefresh={transfers.refreshTransfers}
          isLoading={transfers.isLoading}
          isOpen={transfersOpen}
          onClearHistory={transfers.clearHistory}
          onClose={() => setTransfersOpen(false)}
          transfers={transfers.transfers}
        />
      </main>
    </AppShell>
  );
}
