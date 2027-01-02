import { useAuthContext } from "@/app/providers/AuthProvider.tsx";
import { useConversationsContext } from "@/app/providers/ConversationsProvider.tsx";
import { useUiCapabilities } from "@/app/providers/UiCapabilitiesProvider.tsx";
import { useUiPreferences } from "@/app/providers/UiPreferencesProvider.tsx";
import { appRoutes } from "@/app/router/routes.ts";
import type { PageProps } from "@/app/router/useAppRouter.ts";
import { hasRealConversationMessages } from "@/entities/conversation/model/conversation.factory.ts";
import type { Message, Source } from "@/entities/conversation/model/types.ts";
import type { DocumentItem } from "@/entities/document/model/types.ts";
import {
  formatLifecycleLabel,
  formatVersionBadge,
  isNonActiveLifecycle,
  lifecycleBadgeClass,
} from "@/entities/document/lib/lifecycle.ts";
import { AgentHistoryList } from "@/features/agents/components/AgentHistoryList.tsx";
import { AgentModeSelector } from "@/features/agents/components/AgentModeSelector.tsx";
import { AgentRunPanel } from "@/features/agents/components/AgentRunPanel.tsx";
import { useAgentExecution } from "@/features/agents/hooks/useAgentExecution.ts";
import { useChat } from "@/features/chat/hooks/useChat.ts";
import { buildPersonalizedGreeting } from "@/features/chat/lib/greeting.ts";
import { useConversations } from "@/features/conversations/hooks/useConversations.ts";
import { DocumentPreviewModal } from "@/features/document-access/ui/DocumentPreviewModal.tsx";
import { ExportHistory } from "@/features/document-export/ExportHistory.tsx";
import { useExports } from "@/features/document-export/useExports.ts";
import { useDocumentUpload } from "@/features/documents/hooks/useDocumentUpload.ts";
import { useTransfers } from "@/features/transfers/hooks/useTransfers.ts";
import { FloatingPortal } from "@/shared/components/FloatingPortal/FloatingPortal.tsx";
import { TransferModal } from "@/shared/components/TransferModal/TransferModal.tsx";
import { TransferWarning } from "@/shared/components/TransferModal/TransferWarning.tsx";
import { useScrollToBottom } from "@/shared/hooks/useScrollToBottom.ts";
import { useSidebarState } from "@/shared/hooks/useSidebarState.ts";
import { AppShell } from "@/shared/layouts/AppShell.tsx";
import { ChatComposer } from "@/widgets/ChatComposer/ChatComposer.tsx";
import { ChatMessages } from "@/widgets/ChatMessages/ChatMessages.tsx";
import { Sidebar } from "@/widgets/Sidebar/Sidebar.tsx";
import {
  AlertTriangle,
  ChevronDown,
  FileDown,
  FileSearch,
  Layers,
  MessageSquare,
  X,
} from "@/shared/components/Icon";
import { useEffect, useMemo, useRef, useState } from "react";

export function ChatPage({ onNavigate }: PageProps) {
  const {
    agentClient,
    chatClient,
    conversationClient,
    currentUser,
    documentAccessClient,
    documentClient,
    documentExportClient,
    documentSearchClient,
    documentTransferClient,
    logout,
    profile,
    storageScope,
  } = useAuthContext();
  const capabilities = useUiCapabilities();
  const { preferences, branding, effectiveQuickPrompts } = useUiPreferences();
  const [sidebarOpen, setSidebarOpen] = useSidebarState();
  const [transfersOpen, setTransfersOpen] = useState(false);
  const [exportsOpen, setExportsOpen] = useState(false);
  const [scopeMenuOpen, setScopeMenuOpen] = useState(false);
  const [previewSourceDoc, setPreviewSourceDoc] = useState<DocumentItem | null>(
    null,
  );
  const scopeTriggerRef = useRef<HTMLButtonElement>(null);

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
  const sharedConversations = useConversationsContext();
  const fallbackConversations = useConversations(
    storageScope,
    sharedConversations ? null : conversationClient,
    sharedConversations ? null : documentSearchClient,
    !sharedConversations,
  );
  const conversationsState = sharedConversations || fallbackConversations;

  const {
    activeConversation,
    conversations,
    setActiveId,
    ensurePersistedConversation,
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
    ensurePersistedConversation,
    addMessage,
    setSelectedDocuments,
    selectedFile: documentUpload.selectedFile,
    clearSelectedFile: documentUpload.clearSelectedFile,
    transfers,
  });

  const isStarterState = !hasRealConversationMessages(activeConversation);
  const greeting = useMemo(() => {
    const base = buildPersonalizedGreeting(currentUser, profile);
    if (!preferences.showGreetingByName) {
      return base.split(",")[0];
    }
    const alias = preferences.greetingAlias.trim();
    if (alias) {
      return `${base.split(",")[0]}, ${alias}`;
    }
    return base;
  }, [
    currentUser,
    profile,
    preferences.greetingAlias,
    preferences.showGreetingByName,
  ]);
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

  function handleRegenerateMessage(_message: Message, index: number) {
    if (!activeConversation) return;
    const previousUser = [...(activeConversation.messages || [])]
      .slice(0, index)
      .reverse()
      .find((item) => item.role === "user");
    if (previousUser?.content) {
      void chat.regenerate(previousUser.content);
    }
  }

  function handleOpenSourceDocument(source: Source) {
    if (!source?.documentId) return;
    setPreviewSourceDoc({
      documentId: source.documentId,
      filename: source.filename || "Documento",
      status: "PROCESSED",
      lifecycleStatus: "ACTIVE",
      versionNumber: 1,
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

  const selectedDocs = activeConversation?.selectedDocuments || [];
  const nonActiveDocs = selectedDocs.filter((doc) =>
    isNonActiveLifecycle(doc.lifecycleStatus),
  );

  const scopeControl = (
    <div className="composer-scope-wrap">
      <div className="chat-scope-bar">
        {selectedDocs.length > 0 ? (
          <>
            <span className="chat-scope-label">
              <Layers size={13} aria-hidden="true" />
              <span>Buscando en ({selectedDocs.length}):</span>
            </span>
            <div className="chat-scope-chips" role="list">
              {selectedDocs.map((doc) => (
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
                    {formatVersionBadge(doc.versionNumber, doc.lifecycleStatus)}
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      setSelectedDocuments(
                        selectedDocs.filter(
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
            <div className="chat-scope-actions">
              {onNavigate ? (
                <button
                  type="button"
                  className="chat-scope-reset-btn"
                  onClick={() => onNavigate(appRoutes.documents)}
                >
                  Añadir
                </button>
              ) : null}
              <button
                type="button"
                className="chat-scope-reset-btn"
                onClick={() => setSelectedDocuments([])}
              >
                Todos los vigentes
              </button>
            </div>
          </>
        ) : (
          <div className="chat-scope-dropdown-wrap">
            <button
              ref={scopeTriggerRef}
              type="button"
              className="chat-scope-pill chat-scope-pill--all chat-scope-trigger"
              aria-expanded={scopeMenuOpen}
              aria-haspopup="menu"
              onClick={() => setScopeMenuOpen((prev) => !prev)}
            >
              <Layers size={13} aria-hidden="true" />
              <span>Todos los documentos vigentes</span>
              <ChevronDown size={13} aria-hidden="true" />
            </button>
            <FloatingPortal
              open={scopeMenuOpen}
              anchorRef={scopeTriggerRef}
              onClose={() => setScopeMenuOpen(false)}
              placement="top-start"
              offset={8}
              role="menu"
              ariaLabel="Alcance de búsqueda documental"
              zIndexLayer="dropdown"
              className="chat-scope-menu"
            >
              <button
                type="button"
                role="menuitem"
                className="chat-scope-menu-item active"
                onClick={() => setScopeMenuOpen(false)}
              >
                <Layers size={14} aria-hidden="true" />
                <span>
                  <strong>Todos los documentos vigentes</strong>
                  <small>
                    Consulta automática sobre versiones activas autorizadas
                  </small>
                </span>
              </button>
              {onNavigate && (
                <button
                  type="button"
                  role="menuitem"
                  className="chat-scope-menu-item"
                  onClick={() => {
                    setScopeMenuOpen(false);
                    onNavigate(appRoutes.documents);
                  }}
                >
                  <FileSearch size={14} aria-hidden="true" />
                  <span>
                    <strong>Elegir archivos específicos…</strong>
                    <small>
                      Abre Documentos para fijar uno o varios archivos
                    </small>
                  </span>
                </button>
              )}
            </FloatingPortal>
          </div>
        )}
      </div>
      {nonActiveDocs.length > 0 ? (
        <div className="chat-lifecycle-warning" role="status">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>
            Estás consultando documentos no vigentes (
            {nonActiveDocs
              .map(
                (doc) =>
                  `${doc.filename} · ${formatLifecycleLabel(doc.lifecycleStatus)}`,
              )
              .join(", ")}
            ) para revisión o auditoría. En modo «Todos los documentos vigentes»
            el chat consulta únicamente versiones vigentes.
          </span>
        </div>
      ) : null}
      {chat.lifecycleWarnings.length > 0 && (
        <div className="chat-lifecycle-warning" role="status">
          <AlertTriangle size={14} aria-hidden="true" />
          <span>
            {chat.lifecycleWarnings.map((warning) => (
              <span key={warning.documentId} style={{ marginRight: 8 }}>
                {warning.message ||
                  `${warning.filename} no está vigente (${formatLifecycleLabel(warning.lifecycleStatus)}).`}
                {warning.activeDocumentId && (
                  <button
                    type="button"
                    className="chat-scope-reset-btn"
                    style={{ marginLeft: 8 }}
                    onClick={() => {
                      const nextDocs = selectedDocs
                        .filter((d) => d.documentId !== warning.documentId)
                        .concat({
                          documentId: warning.activeDocumentId!,
                          filename: warning.activeFilename || warning.filename,
                          status: "PROCESSED",
                          lifecycleStatus: "ACTIVE",
                          versionNumber: warning.activeVersionNumber || 1,
                        });
                      setSelectedDocuments(nextDocs);
                      chat.clearLifecycleWarnings();
                    }}
                  >
                    Cambiar a versión vigente
                  </button>
                )}
              </span>
            ))}
          </span>
        </div>
      )}
    </div>
  );

  const composerElement = (
    <ChatComposer
      fileInputRef={documentUpload.fileInputRef}
      isBusy={chat.isBusy || agentBusy}
      onClearFile={documentUpload.clearSelectedFile}
      onFileChange={documentUpload.handleFileChange}
      onOpenFilePicker={documentUpload.openFilePicker}
      onQuestionChange={chat.setQuestion}
      onSubmit={handleComposerSubmit}
      onStop={chat.isBusy ? chat.stop : undefined}
      onUploadOnly={chat.uploadOnly}
      question={chat.question}
      scopeControl={scopeControl}
      selectedFile={documentUpload.selectedFile}
      isStarterState={isStarterState}
      disclaimer={branding.chatDisclaimer}
      canAttach={capabilities.canUploadDocuments}
      onDictate={(transcript) =>
        chat.setQuestion((prev) => prev + (prev ? " " : "") + transcript)
      }
    />
  );

  return (
    <AppShell
      sidebarOpen={sidebarOpen}
      onSidebarChange={setSidebarOpen}
      pageTitle={
        isStarterState ? "Chat" : activeConversation?.title || "Conversación"
      }
      onNavigate={onNavigate}
      canUseChat={capabilities.canUseChat}
      showNotificationBadge={preferences.showNotificationBadge}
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
          <div className="chat-header-actions">
            {capabilities.canDownloadDocuments && (
              <button
                type="button"
                className="export-history-trigger"
                onClick={() => {
                  setExportsOpen(true);
                  pdfExports.controller.refresh();
                }}
              >
                <FileDown size={16} aria-hidden="true" />
                Exportaciones
              </button>
            )}
            <AgentModeSelector
              mode={executionMode}
              capabilities={agentCapabilities}
              templates={agentTemplates}
              selectedTemplateId={selectedTemplateId}
              onModeChange={setExecutionMode}
              onTemplateChange={setSelectedTemplateId}
            />
          </div>
        </header>

        <ChatMessages
          greeting={greeting}
          starterSubtitle={branding.workspaceSubtitle || undefined}
          quickPrompts={effectiveQuickPrompts}
          showStarterPills={preferences.showStarterPills}
          onPrompt={chat.setQuestion}
          conversations={conversations}
          messages={activeConversation?.messages || []}
          hasOlderMessages={Boolean(activeConversation?.historyBefore)}
          historyError={historyError}
          historyLoading={historyLoading}
          onLoadOlderMessages={loadOlderMessages}
          onExportMessagePdf={
            capabilities.canDownloadDocuments
              ? handleExportMessagePdf
              : undefined
          }
          onRegenerateMessage={handleRegenerateMessage}
          onOpenSource={handleOpenSourceDocument}
          pdfExportState={pdfExports}
          starterComposer={isStarterState ? composerElement : undefined}
          isBusy={chat.isBusy}
          syncError={syncError}
          messagesRef={messagesRef}
        />
        {pdfExports.busyKey && (
          <div className="message-history-controls">
            <button
              type="button"
              className="btn-secondary"
              onClick={pdfExports.controller.cancelPending}
            >
              Cancelar exportación PDF
            </button>
          </div>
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

        {!isStarterState ? composerElement : null}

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
        <DocumentPreviewModal
          document={previewSourceDoc}
          documentAccessClient={documentAccessClient}
          documentClient={documentClient}
          onDownload={() => {}}
          onClose={() => setPreviewSourceDoc(null)}
        />
      </main>
    </AppShell>
  );
}
