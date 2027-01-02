import type { PageProps } from "@/app/router/useAppRouter.ts";
import type {
  DocumentIssueItem,
  DocumentItem,
  Folder as FolderItem,
} from "@/entities/document/model/types.ts";
import type {
  Assignment,
  AssignmentEvent,
  Notification,
} from "@/features/document-access/api/document-access.api.ts";
import { listAssignmentEvents } from "@/features/document-access/api/document-access.api.ts";
import {
  AssignDocumentModal,
  AssignmentHistoryModal,
  AssignmentWorkflowList,
  ConformityModal,
  RejectAssignmentModal,
  WorkflowPagination,
  validateRejectionReason,
} from "@/features/document-access/ui/AssignmentWorkflow.tsx";
import {
  deleteFolder as deleteLibraryFolder,
  updateFolder as updateLibraryFolder,
} from "@/features/document-library/api/document-library.api.ts";
import { CreateFolderDialog } from "@/features/document-library/ui/CreateFolderDialog.tsx";
import {
  MoveDocumentModal,
  formatFolderCount,
} from "@/features/document-library/ui/MoveDocumentModal.tsx";
import { DriveHistory } from "@/features/google-drive-import/DriveHistory.tsx";
import { GoogleDriveImportModal } from "@/features/google-drive-import/GoogleDriveImportModal.tsx";
import type {
  DriveFile,
  DriveInput,
} from "@/features/google-drive-import/types.ts";
import type { ImportEvent } from "@/features/google-drive-import/ui-types.ts";
import { useDriveImport } from "@/features/google-drive-import/useDriveImport.ts";
import { useSidebarState } from "@/shared/hooks/useSidebarState.ts";
import { toError } from "@/shared/lib/errors.ts";
import { formatDate } from "@/shared/utils/format.ts";
import {
  AlertTriangle,
  Bookmark,
  Check,
  ChevronDown,
  Cloud,
  Eye,
  FileArchive,
  FileText,
  Folder,
  LayoutGrid,
  List,
  Plus,
  RefreshCw,
  Send,
  Star,
  Trash2,
  Upload,
  X,
} from "@/shared/components/Icon";
import type { ChangeEvent, FormEvent } from "react";
import { useEffect, useMemo, useRef, useState } from "react";

import { env } from "@/app/config/env.ts";
import { useAuthContext } from "@/app/providers/AuthProvider.tsx";
import { useConversationsContext } from "@/app/providers/ConversationsProvider.tsx";
import { useNotificationsContext } from "@/app/providers/NotificationsProvider.tsx";
import { useUiCapabilities } from "@/app/providers/UiCapabilitiesProvider.tsx";
import { appRoutes } from "@/app/router/routes.ts";
import {
  MAX_CHAT_SELECTED_DOCUMENTS,
  mergeSelectedDocuments,
  useConversations,
} from "@/features/conversations/hooks/useConversations.ts";
import {
  acceptAssignment,
  assignDocument,
  cancelAssignment,
  deleteDocument,
  downloadDocument,
  listAssignedToMe,
  listDocumentIssues,
  listManagedByMe,
  listNotifications,
  markNotificationRead,
  rejectAssignment,
  signAssignment,
} from "@/features/document-access/api/document-access.api";
import { useWorkflowList } from "@/features/document-access/hooks/useWorkflowList.ts";
import { DocumentPreviewModal } from "@/features/document-access/ui/DocumentPreviewModal.tsx";
import { useDocumentLibrary } from "@/features/document-library/hooks/useDocumentLibrary.ts";
import { buildChatSelection } from "@/features/document-search/api/document-search.api";
import { useDocumentSearch } from "@/features/document-search/hooks/useDocumentSearch.ts";
import { DocumentResultCard } from "@/features/document-search/ui/DocumentResultCard.tsx";
import { DocumentSearchBar } from "@/features/document-search/ui/DocumentSearchBar.tsx";
import { MarkdownBatchImportCard } from "@/features/markdown-import/MarkdownBatchImportCard.tsx";
import {
  runDocumentDownload,
  runDocumentUpload,
} from "@/features/transfers/document-transfer-flows.ts";
import { useTransfers } from "@/features/transfers/hooks/useTransfers.ts";
import { ConfirmModal } from "@/shared/components/ConfirmModal/ConfirmModal.tsx";
import { FloatingPortal } from "@/shared/components/FloatingPortal/FloatingPortal.tsx";
import { ModalDialog } from "@/shared/components/ModalDialog.tsx";
import { TransferModal } from "@/shared/components/TransferModal/TransferModal.tsx";
import { TransferWarning } from "@/shared/components/TransferModal/TransferWarning.tsx";
import { AppShell } from "@/shared/layouts/AppShell.tsx";
import { Sidebar } from "@/widgets/Sidebar/Sidebar.tsx";

// Nuevos importadores para gestión de carga y mapeo de carpetas
import { listUsers } from "@/features/auth/api/user-management.api";
import { LibraryPagination } from "@/features/document-library/ui/LibraryPagination.tsx";
import { waitForDocumentProcessed } from "@/features/documents/api/document-status.poller";
import {
  renameDocumentTitle,
  reprocessDocument,
  uploadDocument,
} from "@/features/documents/api/document.api";
import { isDocumentProcessed } from "@/features/documents/lib/document-status.ts";
import {
  emitDocumentRenamed,
  splitFilenameTitle,
  validateDocumentTitleInput,
} from "@/features/documents/lib/document-title.ts";
import {
  isConvertibleOfficeOrPdfFile,
  isSupportedDocumentFile,
  SUPPORTED_DOCUMENT_ACCEPT,
  SUPPORTED_DOCUMENT_FORMATS_LABEL,
} from "@/features/documents/lib/supported-formats.ts";
import { openGoogleDrivePicker } from "@/features/google-drive-import/google-picker.ts";
import { useDriveConnection } from "@/features/google-drive-import/useDriveConnection.ts";

export function DocumentSearchPage({
  activeView = appRoutes.documents,
  onNavigate,
}: PageProps & { activeView?: string }) {
  const {
    conversationClient,
    currentUser,
    documentAccessClient,
    documentLibraryClient,
    documentSearchClient,
    documentTransferClient,
    documentClient,
    googleDriveImportClient,
    profileSessionKey,
    authClient,
    logout,
    storageScope,
  } = useAuthContext();
  const sharedConversations = useConversationsContext();
  const fallbackConversations = useConversations(
    storageScope,
    sharedConversations ? null : conversationClient,
    sharedConversations ? null : documentSearchClient,
    !sharedConversations,
  );
  const {
    activeConversation,
    addMessage,
    conversations,
    createNewConversation,
    deleteConversation,
    setActiveId,
    setSelectedDocuments,
  } = sharedConversations || fallbackConversations;
  const search = useDocumentSearch(documentSearchClient);
  const library = useDocumentLibrary(documentLibraryClient, search.documents);
  const transfers = useTransfers(documentTransferClient);
  const [sidebarOpen, setSidebarOpen] = useSidebarState();
  const [viewerDocument, setViewerDocument] = useState<DocumentItem | null>(
    null,
  );
  const [actionError, setActionError] = useState("");
  const [uploadStatus, setUploadStatus] = useState("");
  const [retryingIssueId, setRetryingIssueId] = useState<string | null>(null);
  const [transfersOpen, setTransfersOpen] = useState(false);
  const [deleteModal, setDeleteModal] = useState<{
    open: boolean;
    document: DocumentItem | null;
  }>({ open: false, document: null });
  const [moveModal, setMoveModal] = useState<{
    open: boolean;
    document: DocumentItem | null;
  }>({ open: false, document: null });
  const [createFolderModalOpen, setCreateFolderModalOpen] = useState(false);
  const [assignmentModal, setAssignmentModal] = useState<{
    open: boolean;
    document: DocumentItem | null;
  }>({ open: false, document: null });
  const [assignmentForm, setAssignmentForm] = useState({
    userId: "",
    allowDownload: true,
    dueAt: "",
  });
  const [rejectModal, setRejectModal] = useState<{
    open: boolean;
    assignment: Assignment | null;
    reason: string;
    error: string;
    busy: boolean;
  }>({
    open: false,
    assignment: null,
    reason: "",
    error: "",
    busy: false,
  });
  const [conformityModal, setConformityModal] = useState<{
    open: boolean;
    assignment: Assignment | null;
    busy: boolean;
  }>({
    open: false,
    assignment: null,
    busy: false,
  });
  const managedPrefetchedRef = useRef(false);
  const [tenantUsers, setTenantUsers] = useState<
    Awaited<ReturnType<typeof listUsers>>
  >([]);
  const [historyModal, setHistoryModal] = useState<{
    assignment: Assignment | null;
    events: AssignmentEvent[];
    loading: boolean;
    error: string;
  }>({ assignment: null, events: [], loading: false, error: "" });
  const usersById = useMemo(() => {
    const map = new Map<string, string>();
    for (const u of tenantUsers) {
      const fullName = `${u.firstName || ""} ${u.lastName || ""}`.trim();
      map.set(String(u.id), fullName || `@${u.username}`);
    }
    if (currentUser?.id) {
      map.set(
        String(currentUser.id),
        currentUser.displayName || currentUser.username,
      );
    }
    return map;
  }, [tenantUsers, currentUser]);
  const assigned = useWorkflowList(documentAccessClient, listAssignedToMe);
  const managed = useWorkflowList(documentAccessClient, listManagedByMe);
  const notificationList = useWorkflowList(
    documentAccessClient,
    listNotifications,
  );
  const issues = useWorkflowList(documentAccessClient, listDocumentIssues);
  const assignedDocuments = assigned.items;
  const managedDocuments = managed.items;
  const notifications = notificationList.items;
  const issueDocuments = issues.items;
  const [viewMode, setViewMode] = useState("grid");
  const [showIssues, setShowIssues] = useState(false);
  const [addMenuOpen, setAddMenuOpen] = useState(false);
  const [batchModalOpen, setBatchModalOpen] = useState(false);
  const [renameModal, setRenameModal] = useState<{
    open: boolean;
    document: DocumentItem | null;
    titleDraft: string;
    error: string;
    saving: boolean;
  }>({
    open: false,
    document: null,
    titleDraft: "",
    error: "",
    saving: false,
  });
  const addTriggerRef = useRef<HTMLButtonElement>(null);
  const [driveModalOpen, setDriveModalOpen] = useState(false);
  const drive = useDriveConnection(googleDriveImportClient, profileSessionKey);
  const driveConnection = drive.connection;
  const [driveFileIds, setDriveFileIds] = useState("");
  const [selectedDriveFiles, setSelectedDriveFiles] = useState<DriveFile[]>([]);
  const importing = useDriveImport(
    googleDriveImportClient,
    profileSessionKey,
    driveConnection,
    drive.busy,
  );
  const driveImportBusy = importing.busy;
  useEffect(() => {
    setSelectedDriveFiles([]);
    setDriveFileIds("");
  }, [googleDriveImportClient, driveConnection.providerAccountId]);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const capabilities = useUiCapabilities();
  const globalNotifications = useNotificationsContext();
  const canAssignDocuments = capabilities.canAssignDocuments;
  const canUploadDocuments = capabilities.canUploadDocuments;
  const canDownloadDocuments = capabilities.canDownloadDocuments;
  const canManageDocuments = capabilities.canManageDocuments;
  const canUseIntegrations = capabilities.canUseIntegrations;

  useEffect(() => {
    function openTransfers() {
      setTransfersOpen(true);
    }

    window.addEventListener("blandskron:open-transfers", openTransfers);
    return () => {
      window.removeEventListener("blandskron:open-transfers", openTransfers);
    };
  }, []);

  useEffect(() => {
    if (!canAssignDocuments) return;
    listUsers(authClient)
      .then(setTenantUsers)
      .catch(() => setTenantUsers([]));
  }, [authClient, canAssignDocuments]);

  const closeFolder = library.closeFolder;
  useEffect(() => {
    if (activeView !== appRoutes.documentFolders) {
      closeFolder();
    }
  }, [activeView, closeFolder]);

  const handleTriggerUpload = () => {
    if (!canUploadDocuments) {
      setActionError("No tienes permiso para subir documentos.");
      return;
    }
    fileInputRef.current?.click();
  };

  const handleOpenDriveModal = async () => {
    setDriveModalOpen(true);
    setActionError("");
    await drive.refresh();
  };

  const handleConnectDrive = drive.connect;

  const handleImportDriveFiles = (
    event: ImportEvent,
    previousInput: DriveInput | null = null,
  ) => {
    event.preventDefault();
    const files = selectedDriveFiles.length
      ? selectedDriveFiles
      : driveFileIds
          .split(/[\n,]/)
          .map((v) => v.trim())
          .filter(Boolean)
          .map((fileId) => ({ fileId }));
    return importing.controller.import(
      previousInput || {
        files,
        folderId: library.selectedFolder?.folderId || null,
        metadata: { imported_from_ui: true },
      },
      driveConnection.version,
      async (_result, current) => {
        if (!previousInput) {
          setDriveFileIds("");
          setSelectedDriveFiles([]);
        }
        setDriveModalOpen(false);
        await search.runSearch();
        if (current()) await library.refreshLibrary();
      },
      drive.refresh,
    );
  };
  const handleOpenGooglePicker = () =>
    importing.controller.picker(
      (signal) =>
        openGoogleDrivePicker({
          connection: driveConnection,
          signal,
          appId: env.googlePickerAppId,
          clientId: env.googleClientId,
          developerKey: env.googlePickerApiKey,
        }),
      (files) => {
        setSelectedDriveFiles(files);
        setDriveFileIds(files.map((file) => file.fileId).join("\n"));
      },
    );

  const handleUploadFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setActionError("");
    if (!isSupportedDocumentFile(file)) {
      setActionError(
        `Formato no soportado para «${file.name}». Usa ${SUPPORTED_DOCUMENT_FORMATS_LABEL}.`,
      );
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    const maxUploadBytes = 20 * 1024 * 1024;
    if (file.size > maxUploadBytes) {
      setActionError(
        `«${file.name}» supera el límite máximo permitido de 20 MiB.`,
      );
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    const existingDuplicate = (search.documents || []).find(
      (doc) =>
        doc.filename.trim().toLowerCase() === file.name.trim().toLowerCase(),
    );
    if (
      existingDuplicate &&
      typeof window !== "undefined" &&
      !window.confirm(
        `Ya existe un documento llamado «${existingDuplicate.filename}». Si deseas reemplazarlo manteniendo el historial, cancela y usa «Subir nueva versión» desde el menú del documento.\n\n¿Deseas subirlo igualmente como un documento nuevo?`,
      )
    ) {
      if (fileInputRef.current) fileInputRef.current.value = "";
      return;
    }
    setUploadStatus(
      isConvertibleOfficeOrPdfFile(file)
        ? `Convirtiendo e indexando «${file.name}» localmente…`
        : `Procesando e indexando «${file.name}»…`,
    );
    try {
      const uploaded = await runDocumentUpload({
        transfers,
        file,
        upload: () => uploadDocument(documentClient, { file }),
        poll: (id) => waitForDocumentProcessed(documentClient, id),
        isProcessed: isDocumentProcessed,
      });
      if (library.selectedFolder?.folderId && uploaded?.documentId) {
        await library
          .moveDocument(uploaded, library.selectedFolder.folderId)
          .catch(() => {});
      }
      await Promise.all([
        search.runSearch(),
        library.refreshLibrary(),
        issues.reload(),
      ]);
    } catch (caughtError) {
      const err = toError(caughtError);
      setActionError(err.message);
      await issues.reload();
    } finally {
      setUploadStatus("");
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  async function openAssignmentHistory(assignment: Assignment) {
    setHistoryModal({
      assignment,
      events: [],
      loading: true,
      error: "",
    });
    try {
      const page = await listAssignmentEvents(
        documentAccessClient,
        assignment.assignmentId,
      );
      setHistoryModal({
        assignment,
        events: page.items,
        loading: false,
        error: "",
      });
    } catch (caught) {
      setHistoryModal({
        assignment,
        events: [],
        loading: false,
        error: toError(caught).message || "No se pudo cargar el historial.",
      });
    }
  }

  async function handleRenameSelectedFolder() {
    if (!library.selectedFolder) return;
    const nextName = window.prompt(
      "Nuevo nombre para la carpeta:",
      library.selectedFolder.name,
    );
    if (
      !nextName ||
      !nextName.trim() ||
      nextName.trim() === library.selectedFolder.name
    ) {
      return;
    }
    setActionError("");
    try {
      await updateLibraryFolder(
        documentLibraryClient,
        library.selectedFolder.folderId,
        { name: nextName.trim() },
      );
      await library.refreshLibrary();
    } catch (caught) {
      setActionError(
        toError(caught).message || "No se pudo renombrar la carpeta.",
      );
    }
  }

  async function handleDeleteSelectedFolder() {
    if (!library.selectedFolder) return;
    const confirmed = window.confirm(
      `¿Eliminar la carpeta «${library.selectedFolder.name}»? Los documentos conservarán su acceso en la biblioteca.`,
    );
    if (!confirmed) return;
    setActionError("");
    try {
      await deleteLibraryFolder(
        documentLibraryClient,
        library.selectedFolder.folderId,
      );
      library.closeFolder();
      await library.refreshLibrary();
    } catch (caught) {
      setActionError(
        toError(caught).message || "No se pudo eliminar la carpeta.",
      );
    }
  }

  async function sendToChat(document: DocumentItem) {
    if (!activeConversation?.id) return;
    setActionError("");
    const currentSelected = activeConversation.selectedDocuments || [];
    const merged = mergeSelectedDocuments(
      currentSelected,
      [document],
      MAX_CHAT_SELECTED_DOCUMENTS,
    );
    if (merged.limitExceeded) {
      setActionError(
        `Puedes seleccionar hasta ${MAX_CHAT_SELECTED_DOCUMENTS} documentos por conversación. Quita alguno o vuelve a «Todos los documentos».`,
      );
      return;
    }

    const mergedIds = merged.documents.map((item) => item.documentId);
    const selection = await buildChatSelection(documentSearchClient, {
      documentIds: mergedIds,
      sessionId: activeConversation.isDraft ? undefined : activeConversation.id,
    });
    const nextDocuments = selection.documents.length
      ? selection.documents
      : merged.documents;

    await setSelectedDocuments(nextDocuments);
    if (!activeConversation.isDraft) {
      const message =
        nextDocuments.length > 1
          ? `Documento añadido al chat: ${document.filename}. Ahora consultas ${nextDocuments.length} documentos (${nextDocuments.map((item) => item.filename).join(", ")}).`
          : `Documento seleccionado: ${document.filename}. Ya puedes pedirme que lo analice.`;
      if (
        !activeConversation.messages?.some((item) => item.content === message)
      ) {
        addMessage({ role: "assistant", content: message, sources: [] });
      }
    }
    onNavigate?.(appRoutes.chat);
  }

  function previewDocument(document: DocumentItem) {
    setActionError("");
    setViewerDocument(document);
  }

  async function handleRetryIssue(issue: DocumentIssueItem) {
    if (retryingIssueId) return;
    setActionError("");
    setRetryingIssueId(issue.documentId);
    try {
      await reprocessDocument(documentClient, issue.documentId);
      await Promise.all([
        issues.reload(),
        search.runSearch(),
        library.refreshLibrary(),
      ]);
    } catch (caughtError) {
      const requestError = toError(caughtError);
      setActionError(requestError.message);
      await issues.reload();
    } finally {
      setRetryingIssueId(null);
    }
  }

  async function downloadSelectedDocument(document: DocumentItem) {
    setActionError("");
    try {
      await runDocumentDownload({
        transfers,
        document,
        download: () => downloadDocument(documentAccessClient, document),
      });
    } catch (caughtError) {
      const requestError = toError(caughtError);
      setActionError(requestError.message);
    }
  }

  function openDeleteModal(document: DocumentItem) {
    setDeleteModal({ open: true, document });
  }

  function closeDeleteModal() {
    setDeleteModal({ open: false, document: null });
  }

  function openMoveModal(document: DocumentItem) {
    setMoveModal({ open: true, document });
  }

  function openAssignmentModal(document: DocumentItem) {
    setAssignmentModal({ open: true, document });
    setAssignmentForm({ userId: "", allowDownload: true, dueAt: "" });
    if (
      !managedPrefetchedRef.current &&
      managedDocuments.length === 0 &&
      !managed.loading &&
      !managed.error
    ) {
      managedPrefetchedRef.current = true;
      void managed.reload();
    }
  }

  function closeMoveModal() {
    setMoveModal({ open: false, document: null });
  }

  async function confirmDeleteDocument() {
    if (!deleteModal.document) return;
    setActionError("");
    try {
      await deleteDocument(
        documentAccessClient,
        deleteModal.document.documentId,
      );
      await Promise.all([
        search.runSearch(),
        library.refreshLibrary(),
        issues.reload(),
      ]);
      closeDeleteModal();
    } catch (caughtError) {
      const requestError = toError(caughtError);
      setActionError(requestError.message);
    }
  }

  async function moveSelectedDocument(folderId: string | null = null) {
    if (!moveModal.document) return;
    setActionError("");
    const moved = await library.moveDocument(moveModal.document, folderId);
    if (moved) {
      await search.runSearch();
      closeMoveModal();
    }
  }

  async function submitAssignment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!assignmentModal.document || !assignmentForm.userId) return;
    setActionError("");
    try {
      await assignDocument(
        documentAccessClient,
        assignmentModal.document.documentId,
        assignmentForm,
      );
      setAssignmentModal({ open: false, document: null });
      await managed.reload();
    } catch (caughtError) {
      const requestError = toError(caughtError);
      setActionError(requestError.message);
    }
  }

  async function updateAssignment(assignment: Assignment, action: string) {
    setActionError("");
    if (action === "reject") {
      setRejectModal({
        open: true,
        assignment,
        reason: "",
        error: "",
        busy: false,
      });
      return;
    }
    if (action === "sign") {
      setConformityModal({ open: true, assignment, busy: false });
      return;
    }
    try {
      if (action === "accept")
        await acceptAssignment(documentAccessClient, assignment.assignmentId);
      if (action === "cancel")
        await cancelAssignment(documentAccessClient, assignment.assignmentId);
      await Promise.all([
        assigned.reload(),
        managed.reload(),
        notificationList.reload(),
      ]);
    } catch (caughtError) {
      const requestError = toError(caughtError);
      setActionError(requestError.message);
      if (requestError.status === 409) {
        await Promise.all([
          assigned.reload(),
          managed.reload(),
          notificationList.reload(),
        ]);
      }
    }
  }

  async function submitRejectAssignment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!rejectModal.assignment) return;
    const validation = validateRejectionReason(rejectModal.reason);
    if (!validation.valid) {
      setRejectModal((prev) => ({ ...prev, error: validation.error }));
      return;
    }
    setActionError("");
    setRejectModal((prev) => ({ ...prev, error: "", busy: true }));
    try {
      await rejectAssignment(
        documentAccessClient,
        rejectModal.assignment.assignmentId,
        validation.trimmed,
      );
      setRejectModal({
        open: false,
        assignment: null,
        reason: "",
        error: "",
        busy: false,
      });
      await Promise.all([
        assigned.reload(),
        managed.reload(),
        notificationList.reload(),
      ]);
    } catch (caughtError) {
      const requestError = toError(caughtError);
      setRejectModal((prev) => ({
        ...prev,
        busy: false,
        error: requestError.message,
      }));
      if (requestError.status === 409) {
        await Promise.all([
          assigned.reload(),
          managed.reload(),
          notificationList.reload(),
        ]);
      }
    }
  }

  async function confirmConformityAssignment() {
    if (!conformityModal.assignment) return;
    setActionError("");
    setConformityModal((prev) => ({ ...prev, busy: true }));
    try {
      await signAssignment(
        documentAccessClient,
        conformityModal.assignment.assignmentId,
        currentUser?.displayName ||
          currentUser?.username ||
          "Conformidad interna",
      );
      setConformityModal({ open: false, assignment: null, busy: false });
      await Promise.all([
        assigned.reload(),
        managed.reload(),
        notificationList.reload(),
      ]);
    } catch (caughtError) {
      const requestError = toError(caughtError);
      setActionError(requestError.message);
      setConformityModal((prev) => ({ ...prev, busy: false }));
      if (requestError.status === 409) {
        await Promise.all([
          assigned.reload(),
          managed.reload(),
          notificationList.reload(),
        ]);
      }
    }
  }

  async function readNotification(notification: Notification) {
    try {
      await markNotificationRead(
        documentAccessClient,
        notification.notificationId,
      );
      await Promise.all([
        notificationList.reload(),
        globalNotifications?.refresh(),
      ]);
    } catch (caughtError) {
      const requestError = toError(caughtError);
      setActionError(requestError.message);
    }
  }

  function closePreview() {
    setViewerDocument(null);
  }

  function openRenameModal(document: DocumentItem) {
    const { baseName } = splitFilenameTitle(document.filename);
    setRenameModal({
      open: true,
      document,
      titleDraft: baseName,
      error: "",
      saving: false,
    });
  }

  function closeRenameModal() {
    setRenameModal({
      open: false,
      document: null,
      titleDraft: "",
      error: "",
      saving: false,
    });
  }

  function handleDocumentRenamedSync(documentId: string, filename: string) {
    setViewerDocument((current) =>
      current && current.documentId === documentId
        ? { ...current, filename }
        : current,
    );
  }

  async function submitRenameDocument(event: FormEvent) {
    event.preventDefault();
    const target = renameModal.document;
    if (!target || renameModal.saving) return;
    const validation = validateDocumentTitleInput(
      renameModal.titleDraft,
      target.filename,
    );
    if (!validation.ok) {
      setRenameModal((current) => ({ ...current, error: validation.error }));
      return;
    }
    setRenameModal((current) => ({ ...current, saving: true, error: "" }));
    try {
      const updated = await renameDocumentTitle(
        documentClient,
        target.documentId,
        renameModal.titleDraft,
      );
      emitDocumentRenamed(target.documentId, updated.filename);
      handleDocumentRenamedSync(target.documentId, updated.filename);
      closeRenameModal();
      await Promise.all([
        search.runSearch(),
        library.refreshLibrary(),
        issues.reload(),
      ]);
    } catch (caughtError) {
      setRenameModal((current) => ({
        ...current,
        saving: false,
        error: toError(caughtError).message,
      }));
    }
  }

  const isFoldersView = activeView === appRoutes.documentFolders;
  const isFavoritesView = activeView === appRoutes.documentFavorites;
  const isAssignmentsView = activeView === appRoutes.documentAssignments;
  const isManagedView = activeView === appRoutes.documentManaged;
  const isMyAccessView = isFavoritesView || isAssignmentsView || isManagedView;
  const isNotificationsView = activeView === appRoutes.documentNotifications;
  const isIssuesView = activeView === appRoutes.documents && showIssues;
  const isAllDocumentsView = activeView === appRoutes.documents && !showIssues;

  const activeDocuments = isFavoritesView
    ? library.favoriteDocuments
    : isFoldersView && library.selectedFolder
      ? library.folderDocuments
      : search.documents;

  const documentPageKey = isFavoritesView
    ? "favorites"
    : isFoldersView
      ? "content"
      : null;

  const totalLibraryCount =
    search.total || search.documents.length || library.recentDocuments.length;

  const combinedError =
    (isAllDocumentsView ? search.error : "") ||
    drive.error ||
    importing.error ||
    actionError ||
    assigned.error ||
    managed.error ||
    notificationList.error ||
    issues.error ||
    library.error;

  const renameTargetExtension = renameModal.document
    ? splitFilenameTitle(renameModal.document.filename).extension
    : "";

  return (
    <AppShell
      sidebarOpen={sidebarOpen}
      onSidebarChange={setSidebarOpen}
      pageTitle="Documentos"
      onNavigate={onNavigate}
      sidebar={
        <Sidebar
          collapsed={!sidebarOpen}
          activeConversation={activeConversation}
          activeRoute={activeView}
          conversations={conversations}
          onClose={() => setSidebarOpen(false)}
          onOpen={() => setSidebarOpen(true)}
          onCreateConversation={createNewConversation}
          onDeleteConversation={deleteConversation}
          onLogout={logout}
          onNavigate={onNavigate}
          onSelectConversation={setActiveId}
          user={currentUser}
        />
      }
    >
      <main
        id="main-content"
        tabIndex={-1}
        className="document-search-page blandskron-screen"
      >
        <input
          type="file"
          ref={fileInputRef}
          accept={SUPPORTED_DOCUMENT_ACCEPT}
          onChange={handleUploadFile}
          style={{ display: "none" }}
        />

        <section className="document-search-content">
          {/* Cabecera limpia de Biblioteca */}
          <div className="library-title-row">
            <div className="library-title-copy">
              <p className="kd-eyebrow">
                <span className="kd-eyebrow-dot" aria-hidden="true" />
                <span>KronDocs · Biblioteca</span>
              </p>
              <div className="library-heading-line">
                <h1>Documentos</h1>
                <span className="library-count-pill">
                  {totalLibraryCount}{" "}
                  {totalLibraryCount === 1 ? "documento" : "documentos"}
                </span>
              </div>
              <p>
                Organiza, consulta y gestiona tus archivos (
                {SUPPORTED_DOCUMENT_FORMATS_LABEL}).
              </p>
            </div>
            <div className="library-header-actions">
              <button
                className="action-button-secondary"
                type="button"
                disabled={library.isLoading}
                onClick={() =>
                  Promise.all([
                    library.refreshLibrary(),
                    search.runSearch(),
                    issues.reload(),
                  ])
                }
              >
                <RefreshCw size={15} aria-hidden="true" /> Actualizar
              </button>
              {(canUploadDocuments || canManageDocuments) && (
                <button
                  className="action-button-secondary"
                  type="button"
                  onClick={() => setCreateFolderModalOpen(true)}
                >
                  <Folder size={15} aria-hidden="true" /> Nueva Carpeta
                </button>
              )}
              <div className="library-add-dropdown-wrap">
                <button
                  ref={addTriggerRef}
                  className="action-button-primary library-add-trigger"
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={addMenuOpen}
                  disabled={
                    (!canUploadDocuments && !canUseIntegrations) ||
                    Boolean(uploadStatus)
                  }
                  onClick={() => setAddMenuOpen((current) => !current)}
                >
                  <Plus size={16} aria-hidden="true" />
                  <span>
                    {uploadStatus ? "Procesando archivo…" : "Agregar"}
                  </span>
                  <ChevronDown size={14} aria-hidden="true" />
                </button>
                <FloatingPortal
                  open={addMenuOpen}
                  anchorRef={addTriggerRef}
                  onClose={() => setAddMenuOpen(false)}
                  placement="bottom-end"
                  role="menu"
                  ariaLabel="Opciones para agregar documentos"
                  className="library-add-menu"
                >
                  <button
                    type="button"
                    role="menuitem"
                    className="library-add-menu-item"
                    disabled={!canUploadDocuments || Boolean(uploadStatus)}
                    onClick={() => {
                      setAddMenuOpen(false);
                      handleTriggerUpload();
                    }}
                  >
                    <Upload size={16} aria-hidden="true" />
                    <span>
                      <strong>Subir archivo</strong>
                      <small>
                        PDF, Word, Excel, PowerPoint, Markdown o TXT
                      </small>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="library-add-menu-item"
                    disabled={!canUploadDocuments}
                    onClick={() => {
                      setAddMenuOpen(false);
                      setBatchModalOpen(true);
                    }}
                  >
                    <FileArchive size={16} aria-hidden="true" />
                    <span>
                      <strong>Importar colección (Markdown / ZIP)</strong>
                      <small>
                        Sube varios archivos o un paquete comprimido
                      </small>
                    </span>
                  </button>
                  {canUseIntegrations && (
                    <button
                      type="button"
                      role="menuitem"
                      className="library-add-menu-item"
                      disabled={drive.busy}
                      onClick={() => {
                        setAddMenuOpen(false);
                        handleOpenDriveModal();
                      }}
                    >
                      <Cloud size={16} aria-hidden="true" />
                      <span>
                        <strong>Importar desde Google Drive</strong>
                        <small>
                          Trae documentos desde tu cuenta de Google conectada
                        </small>
                      </span>
                    </button>
                  )}
                </FloatingPortal>
              </div>
            </div>
          </div>

          {uploadStatus && (
            <div
              className="settings-ai-alert settings-ai-alert-ok"
              role="status"
              aria-live="polite"
            >
              {uploadStatus}
            </div>
          )}

          {/* 4 Vistas consolidadas */}
          <nav
            className="documents-subtabs"
            aria-label="Vistas de la biblioteca"
          >
            <button
              className={`documents-subtab-btn ${isAllDocumentsView ? "active" : ""}`}
              aria-current={isAllDocumentsView ? "page" : undefined}
              onClick={() => {
                setShowIssues(false);
                onNavigate?.(appRoutes.documents);
              }}
              type="button"
            >
              <FileText size={15} aria-hidden="true" />
              <span>Todos</span>
            </button>
            <button
              className={`documents-subtab-btn ${isFoldersView ? "active" : ""}`}
              aria-current={isFoldersView ? "page" : undefined}
              onClick={() => {
                setShowIssues(false);
                onNavigate?.(appRoutes.documentFolders);
              }}
              type="button"
            >
              <Folder size={15} aria-hidden="true" />
              <span>Carpetas</span>
            </button>
            <button
              className={`documents-subtab-btn ${isMyAccessView ? "active" : ""}`}
              aria-current={isMyAccessView ? "page" : undefined}
              onClick={() => {
                setShowIssues(false);
                onNavigate?.(appRoutes.documentFavorites);
              }}
              type="button"
            >
              <Bookmark size={15} aria-hidden="true" />
              <span>Mis accesos</span>
            </button>
            <button
              className={`documents-subtab-btn ${isIssuesView ? "active" : ""}`}
              aria-current={isIssuesView ? "page" : undefined}
              type="button"
              onClick={() => {
                setShowIssues(true);
                onNavigate?.(appRoutes.documents);
              }}
            >
              <AlertTriangle size={15} aria-hidden="true" />
              <span>Pendientes / Fallidos</span>
              {issueDocuments.length > 0 ? (
                <span className="documents-subtab-count">
                  {issueDocuments.length}
                </span>
              ) : null}
            </button>
          </nav>

          {/* Sub-filtros compactos dentro de Mis accesos */}
          {isMyAccessView && (
            <div
              className="documents-my-access-bar"
              role="group"
              aria-label="Filtros de Mis accesos"
            >
              <button
                type="button"
                className={`documents-pill-filter ${isFavoritesView ? "active" : ""}`.trim()}
                aria-pressed={isFavoritesView}
                onClick={() => onNavigate?.(appRoutes.documentFavorites)}
              >
                <Star size={14} aria-hidden="true" />
                <span>Favoritos</span>
              </button>
              <button
                type="button"
                className={`documents-pill-filter ${isAssignmentsView ? "active" : ""}`.trim()}
                aria-pressed={isAssignmentsView}
                onClick={() => onNavigate?.(appRoutes.documentAssignments)}
              >
                <Check size={14} aria-hidden="true" />
                <span>Asignados a mí</span>
              </button>
              {canAssignDocuments && (
                <button
                  type="button"
                  className={`documents-pill-filter ${isManagedView ? "active" : ""}`.trim()}
                  aria-pressed={isManagedView}
                  onClick={() => onNavigate?.(appRoutes.documentManaged)}
                >
                  <Send size={14} aria-hidden="true" />
                  <span>Gestionados</span>
                </button>
              )}
            </div>
          )}

          {/* Barra de herramientas en vista Todos */}
          {isAllDocumentsView && (
            <div className="documents-control-row">
              <DocumentSearchBar
                isLoading={search.isLoading}
                query={search.query}
                onQueryChange={search.setQuery}
                onSearch={search.runSearch}
              />
              <div className="documents-control-filters">
                <label className="documents-lifecycle-filter">
                  <span className="sr-only">Filtrar por vigencia</span>
                  <select
                    aria-label="Filtrar por vigencia"
                    className="documents-lifecycle-select"
                    value={search.lifecycleStatus}
                    onChange={(event) =>
                      void search.setLifecycleStatus(event.target.value)
                    }
                  >
                    <option value="ACTIVE">Vigentes</option>
                    <option value="DRAFT">Borradores</option>
                    <option value="SUPERSEDED">Obsoletos / Histórico</option>
                    <option value="ALL">Todas las vigencias</option>
                  </select>
                </label>
                <label className="documents-lifecycle-filter">
                  <span className="sr-only">Filtrar por tipo de archivo</span>
                  <select
                    aria-label="Filtrar por tipo de archivo"
                    className="documents-lifecycle-select"
                    value={search.mimeType}
                    onChange={(event) =>
                      void search.setMimeType(event.target.value)
                    }
                  >
                    <option value="">Todos los formatos</option>
                    <option value="application/pdf">PDF</option>
                    <option value="application/vnd.openxmlformats-officedocument.wordprocessingml.document">
                      Word (DOCX)
                    </option>
                    <option value="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet">
                      Excel (XLSX)
                    </option>
                    <option value="application/vnd.openxmlformats-officedocument.presentationml.presentation">
                      PowerPoint (PPTX)
                    </option>
                    <option value="text/markdown">Markdown</option>
                    <option value="text/plain">Texto plano</option>
                  </select>
                </label>
                <label className="documents-lifecycle-filter">
                  <span className="sr-only">Filtrar por origen</span>
                  <select
                    aria-label="Filtrar por origen"
                    className="documents-lifecycle-select"
                    value={search.source}
                    onChange={(event) =>
                      void search.setSource(event.target.value)
                    }
                  >
                    <option value="">Todos los orígenes</option>
                    <option value="upload">Carga directa</option>
                    <option value="google_drive">Google Drive</option>
                  </select>
                </label>
                <label className="documents-sort-filter">
                  <span className="sr-only">Ordenar documentos</span>
                  <select
                    aria-label="Ordenar documentos"
                    className="documents-lifecycle-select"
                    value={search.sort}
                    onChange={(event) =>
                      void search.setSort(event.target.value)
                    }
                  >
                    <option value="updated_desc">Más recientes</option>
                    <option value="created_desc">Últimos agregados</option>
                    <option value="filename_asc">Nombre (A–Z)</option>
                    <option value="filename_desc">Nombre (Z–A)</option>
                  </select>
                </label>
                <div
                  className="layout-toggle-group"
                  role="group"
                  aria-label="Presentación de documentos"
                >
                  <button
                    className={`layout-btn ${viewMode === "grid" ? "active" : ""}`}
                    onClick={() => setViewMode("grid")}
                    type="button"
                    aria-label="Vista cuadrícula"
                    aria-pressed={viewMode === "grid"}
                  >
                    <LayoutGrid size={17} />
                  </button>
                  <button
                    className={`layout-btn ${viewMode === "list" ? "active" : ""}`}
                    onClick={() => setViewMode("list")}
                    type="button"
                    aria-label="Vista lista"
                    aria-pressed={viewMode === "list"}
                  >
                    <List size={17} />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Contenedor de Vista de Carpetas */}
          {isFoldersView && (
            <section className="folder-management">
              <div className="section-header-row">
                <h3>Carpetas raíz</h3>
                <span className="section-header-badge">
                  {library.folders.length} carpetas cargadas
                </span>
              </div>

              <div className="folder-grid">
                {library.folders.map((folder, index) => {
                  const colors = [
                    "#3b82f6",
                    "#10b981",
                    "#a855f7",
                    "#ef4444",
                    "#f97316",
                    "#eab308",
                  ];
                  const color = colors[index % colors.length];
                  return (
                    <button
                      className={`folder-card ${library.selectedFolder?.folderId === folder.folderId ? "active" : ""}`}
                      key={folder.folderId}
                      onClick={() => library.openFolder(folder)}
                      type="button"
                    >
                      <div
                        className="folder-card-color-icon"
                        style={{ backgroundColor: color }}
                      >
                        <Folder size={20} color="#ffffff" fill="#ffffff" />
                      </div>
                      <div className="folder-card-info">
                        <span className="folder-card-name">{folder.name}</span>
                        <small className="folder-card-count">
                          {formatFolderCount(folder)} archivos
                        </small>
                        <small className="folder-card-time">
                          {formatDate(folder.updatedAt)}
                        </small>
                      </div>
                    </button>
                  );
                })}
                {!library.isLoading && library.folders.length === 0 && (
                  <div className="empty-documents">
                    Aún no tienes carpetas creadas.
                  </div>
                )}
              </div>
              <LibraryPagination
                page={library.pages.folders}
                label="carpetas"
                onLoadMore={() => library.loadMore("folders")}
              />

              {library.selectedFolder && (
                <div className="selected-folder-row">
                  <div>
                    <strong>{library.selectedFolder?.name}</strong>
                    <span>
                      {library.folderDocuments.length}{" "}
                      {library.folderDocuments.length === 1
                        ? "documento cargado"
                        : "documentos cargados"}
                    </span>
                  </div>
                  <div
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      flexWrap: "wrap",
                    }}
                  >
                    {(canUploadDocuments || canManageDocuments) && (
                      <>
                        <button
                          type="button"
                          onClick={() => void handleRenameSelectedFolder()}
                        >
                          Renombrar
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteSelectedFolder()}
                        >
                          Eliminar carpeta
                        </button>
                      </>
                    )}
                    <button type="button" onClick={library.closeFolder}>
                      <X size={15} /> Cerrar carpeta
                    </button>
                  </div>
                </div>
              )}
            </section>
          )}

          {combinedError && (
            <div role="alert" className="login-error">
              {combinedError}
            </div>
          )}

          {/* Contenedor de Vista de Documentos */}
          {(isAssignmentsView || isManagedView) && (
            <>
              <AssignmentWorkflowList
                assignments={
                  isAssignmentsView ? assignedDocuments : managedDocuments
                }
                pagination={isAssignmentsView ? assigned : managed}
                mode={isAssignmentsView ? "assigned" : "managed"}
                usersById={usersById}
                onAction={updateAssignment}
                onPreview={(assignment) =>
                  previewDocument({
                    documentId: assignment.documentId,
                    filename: assignment.filename || "Documento asignado",
                    status: "PROCESSED",
                  })
                }
                onViewHistory={(assignment) =>
                  void openAssignmentHistory(assignment)
                }
                onDownload={(assignment) =>
                  downloadSelectedDocument({
                    documentId: assignment.documentId,
                    filename: assignment.filename || "documento",
                    status: "PROCESSED",
                  })
                }
              />
              <AssignmentHistoryModal
                assignment={historyModal.assignment}
                events={historyModal.events}
                loading={historyModal.loading}
                error={historyModal.error}
                usersById={usersById}
                onClose={() =>
                  setHistoryModal({
                    assignment: null,
                    events: [],
                    loading: false,
                    error: "",
                  })
                }
              />
            </>
          )}

          {isNotificationsView && (
            <section className="documents-list-section">
              <div className="section-header-row">
                <h3>Notificaciones</h3>
                <span className="section-header-badge">
                  {notifications.length} eventos cargados
                </span>
              </div>
              <div className="workflow-list">
                {notifications.map((notification) => (
                  <article
                    className="workflow-card"
                    key={notification.notificationId}
                    style={{ gridTemplateColumns: "1fr" }}
                  >
                    <div>
                      <strong>{notification.title}</strong>
                      <p>{notification.body}</p>
                      {notification.status === "UNREAD" && (
                        <button
                          type="button"
                          className="action-button-secondary"
                          onClick={() => readNotification(notification)}
                        >
                          Marcar como leída
                        </button>
                      )}
                      <span>{formatDate(notification.createdAt)}</span>
                    </div>
                  </article>
                ))}
                {!notifications.length && !notificationList.loading && (
                  <div className="empty-documents">
                    No tienes notificaciones.
                  </div>
                )}
                <WorkflowPagination page={notificationList} />
              </div>
            </section>
          )}

          {isIssuesView && (
            <section className="documents-list-section">
              <div className="section-header-row">
                <h3>Documentos fallidos o pendientes</h3>
                <span className="section-header-badge">
                  {issueDocuments.length} registros
                </span>
              </div>
              <div className="workflow-list">
                {issueDocuments.map((issue) => {
                  const isRetrying = retryingIssueId === issue.documentId;
                  const issueAsDocument: DocumentItem = {
                    documentId: issue.documentId,
                    filename: issue.filename,
                    mimeType: issue.mimeType,
                    status: issue.status,
                    createdAt: issue.createdAt,
                    updatedAt: issue.updatedAt,
                  };
                  return (
                    <article
                      className="workflow-card document-issue-card"
                      key={issue.documentId}
                    >
                      <div className="document-issue-info">
                        <div className="document-issue-header">
                          <strong>{issue.filename}</strong>
                          <span
                            className={`document-issue-badge status-${issue.status.toLowerCase()}`}
                          >
                            {formatIssueStatusLabel(issue.status)}
                          </span>
                        </div>
                        <p className="document-issue-error">
                          {issue.processingError ||
                            "Documento pendiente de completar su procesamiento e indexación."}
                        </p>
                        <span>
                          Última actualización: {formatDate(issue.updatedAt)}
                        </span>
                      </div>
                      <div className="document-issue-actions">
                        <button
                          type="button"
                          className="action-button-secondary"
                          onClick={() => previewDocument(issueAsDocument)}
                        >
                          <Eye size={14} /> Ver detalle
                        </button>
                        {issue.canManage ? (
                          <button
                            type="button"
                            className="action-button-primary"
                            disabled={Boolean(retryingIssueId)}
                            onClick={() => handleRetryIssue(issue)}
                          >
                            <RefreshCw size={14} />{" "}
                            {isRetrying
                              ? "Reintentando…"
                              : "Reintentar procesamiento"}
                          </button>
                        ) : null}
                        {issue.canDelete ? (
                          <button
                            type="button"
                            className="action-button-secondary document-issue-delete-btn"
                            disabled={isRetrying}
                            onClick={() => openDeleteModal(issueAsDocument)}
                          >
                            <Trash2 size={14} /> Eliminar / Limpiar
                          </button>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
                {!issueDocuments.length && !issues.loading && (
                  <div className="empty-documents">
                    No hay documentos fallidos ni pendientes de procesamiento.
                  </div>
                )}
                <WorkflowPagination page={issues} />
              </div>
            </section>
          )}

          {(!isFoldersView || library.selectedFolder) &&
            !isAssignmentsView &&
            !isManagedView &&
            !isNotificationsView &&
            !isIssuesView && (
              <section className="documents-list-section">
                <div
                  className="section-header-row"
                  style={{ marginTop: isFoldersView ? "24px" : "0" }}
                >
                  <h3>
                    {isFavoritesView
                      ? "Favoritos"
                      : isFoldersView
                        ? library.selectedFolder?.name
                        : "Todos los documentos"}
                  </h3>
                  <span className="section-header-badge">
                    {activeDocuments.length}{" "}
                    {activeDocuments.length === 1 ? "documento" : "documentos"}
                  </span>
                </div>

                <div className={`document-results ${viewMode}`}>
                  {activeDocuments.map((document) => (
                    <DocumentResultCard
                      key={document.documentId}
                      document={document}
                      isFavorite={library.favoriteIds.has(document.documentId)}
                      folderName={
                        isFoldersView ? library.selectedFolder?.name : undefined
                      }
                      onDelete={openDeleteModal}
                      onAssign={openAssignmentModal}
                      onDownload={downloadSelectedDocument}
                      onMoveToFolder={openMoveModal}
                      onPreview={previewDocument}
                      onRename={openRenameModal}
                      onSendToChat={sendToChat}
                      onToggleFavorite={library.toggleFavorite}
                      permissions={{
                        assign: canAssignDocuments,
                        delete: canManageDocuments,
                        download: canDownloadDocuments,
                        manage: canManageDocuments,
                        chat: capabilities.canUseChat,
                      }}
                    />
                  ))}
                  {!search.isLoading &&
                    !library.isLoading &&
                    activeDocuments.length === 0 && (
                      <div className="empty-documents">
                        {emptyStateText(activeView, library.selectedFolder)}
                      </div>
                    )}
                </div>
                {documentPageKey ? (
                  <LibraryPagination
                    page={library.pages[documentPageKey]}
                    onLoadMore={() => library.loadMore(documentPageKey)}
                  />
                ) : isAllDocumentsView ? (
                  <LibraryPagination
                    page={{
                      items: search.documents,
                      hasMore: search.hasMore,
                      loading: search.isLoading,
                      error: search.error,
                    }}
                    onLoadMore={() => void search.loadMore()}
                  />
                ) : null}
              </section>
            )}
        </section>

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
          document={viewerDocument}
          documentAccessClient={documentAccessClient}
          documentClient={documentClient}
          allowManage={canManageDocuments}
          onClose={closePreview}
          onDownload={downloadSelectedDocument}
          onSelectDocument={setViewerDocument}
          onDocumentRenamed={handleDocumentRenamedSync}
          onDocumentUpdated={async (createdDocument) => {
            if (createdDocument && library.selectedFolder) {
              await library
                .moveDocument(createdDocument, library.selectedFolder.folderId)
                .catch(() => false);
            }
            await Promise.all([
              search.runSearch(),
              library.refreshLibrary(),
              issues.reload(),
            ]);
          }}
        />
        <ConfirmModal
          isOpen={deleteModal.open}
          title="Confirmar eliminación"
          message={`¿Seguro que deseas eliminar "${deleteModal.document?.filename || "este documento"}"? Esta acción no se puede deshacer.`}
          onCancel={closeDeleteModal}
          onConfirm={confirmDeleteDocument}
        />
        <MoveDocumentModal
          document={moveModal.document}
          folders={library.folders}
          page={library.pages.folders}
          error={library.error}
          onLoadMore={() => library.loadMore("folders")}
          isOpen={moveModal.open}
          onClose={closeMoveModal}
          onMove={moveSelectedDocument}
        />
        <AssignDocumentModal
          document={assignmentModal.document}
          form={assignmentForm}
          isOpen={assignmentModal.open}
          users={tenantUsers}
          existingAssignments={managedDocuments}
          onChange={setAssignmentForm}
          onClose={() => setAssignmentModal({ open: false, document: null })}
          onSubmit={submitAssignment}
        />
        <RejectAssignmentModal
          assignment={rejectModal.assignment}
          isOpen={rejectModal.open}
          reason={rejectModal.reason}
          error={rejectModal.error}
          busy={rejectModal.busy}
          onChangeReason={(value) =>
            setRejectModal((prev) => ({ ...prev, reason: value, error: "" }))
          }
          onClose={() =>
            setRejectModal({
              open: false,
              assignment: null,
              reason: "",
              error: "",
              busy: false,
            })
          }
          onSubmit={submitRejectAssignment}
        />
        <ConformityModal
          assignment={conformityModal.assignment}
          isOpen={conformityModal.open}
          busy={conformityModal.busy}
          onClose={() =>
            setConformityModal({ open: false, assignment: null, busy: false })
          }
          onConfirm={() => void confirmConformityAssignment()}
        />
        <GoogleDriveImportModal
          history={
            <DriveHistory
              client={googleDriveImportClient}
              scope={profileSessionKey}
            />
          }
          onCancel={() => importing.controller.cancel()}
          error={drive.error || importing.error}
          operationScope={profileSessionKey}
          connection={driveConnection}
          fileIds={driveFileIds}
          isBusy={driveImportBusy || drive.busy}
          isOpen={driveModalOpen}
          pickerConfigured={Boolean(
            env.googleClientId && env.googlePickerApiKey,
          )}
          selectedFiles={selectedDriveFiles}
          onClose={() => {
            importing.controller.cancel(false);
            setDriveModalOpen(false);
          }}
          onConnect={handleConnectDrive}
          onDisconnect={drive.disconnect}
          onFileIdsChange={(value) => {
            setDriveFileIds(value);
            setSelectedDriveFiles([]);
          }}
          onImport={handleImportDriveFiles}
          onOpenPicker={handleOpenGooglePicker}
        />

        {batchModalOpen && (
          <ModalDialog
            className="library-batch-modal"
            aria-label="Importar colección (Markdown / ZIP)"
            onClose={() => setBatchModalOpen(false)}
          >
            <div className="library-modal-header">
              <h2>Importar colección</h2>
              <button
                type="button"
                className="icon-action-button"
                aria-label="Cerrar diálogo de importación"
                onClick={() => setBatchModalOpen(false)}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <MarkdownBatchImportCard
              embedded
              documentClient={documentClient}
              onImported={() => {
                void Promise.all([
                  search.runSearch(),
                  library.refreshLibrary(),
                  issues.reload(),
                ]);
              }}
            />
          </ModalDialog>
        )}

        {renameModal.open && renameModal.document && (
          <ModalDialog
            className="library-rename-modal"
            aria-label="Renombrar documento"
            onClose={closeRenameModal}
          >
            <div className="library-modal-header">
              <h2>Renombrar documento</h2>
              <button
                type="button"
                className="icon-action-button"
                aria-label="Cerrar diálogo de renombrado"
                onClick={closeRenameModal}
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>
            <form
              className="library-rename-form"
              onSubmit={(event) => void submitRenameDocument(event)}
            >
              <label className="ui-field-label" htmlFor="rename-doc-input">
                Nombre del documento
                <div className="library-rename-input-wrap">
                  <input
                    id="rename-doc-input"
                    type="text"
                    value={renameModal.titleDraft}
                    autoFocus
                    disabled={renameModal.saving}
                    onChange={(event) =>
                      setRenameModal((current) => ({
                        ...current,
                        titleDraft: event.target.value,
                        error: "",
                      }))
                    }
                  />
                  {renameTargetExtension ? (
                    <span
                      className="library-rename-ext-badge"
                      title="La extensión original se conserva automáticamente"
                    >
                      {renameTargetExtension}
                    </span>
                  ) : null}
                </div>
              </label>
              <p className="library-rename-hint">
                La extensión original se conserva automáticamente para mantener
                la compatibilidad del archivo.
              </p>
              {renameModal.error && (
                <p
                  role="alert"
                  className="settings-ai-alert settings-ai-alert-error"
                >
                  {renameModal.error}
                </p>
              )}
              <div className="library-rename-actions">
                <button
                  type="button"
                  className="action-button-secondary"
                  disabled={renameModal.saving}
                  onClick={closeRenameModal}
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="action-button-primary"
                  disabled={
                    renameModal.saving || !renameModal.titleDraft.trim()
                  }
                >
                  {renameModal.saving ? "Guardando…" : "Guardar nombre"}
                </button>
              </div>
            </form>
          </ModalDialog>
        )}

        {createFolderModalOpen && (
          <CreateFolderDialog
            error={library.error}
            onClose={() => setCreateFolderModalOpen(false)}
            onCreate={async (name) => {
              const folder = await library.addFolder(name);
              if (!folder) return false;
              await library.openFolder(folder);
              return true;
            }}
          />
        )}
      </main>
    </AppShell>
  );
}

function emptyStateText(activeView: string, selectedFolder: FolderItem | null) {
  if (activeView === appRoutes.documentFavorites)
    return "No tienes documentos favoritos.";
  if (activeView === appRoutes.documentFolders && selectedFolder)
    return "Esta carpeta no tiene documentos.";
  return "No hay documentos para estos filtros.";
}

function formatIssueStatusLabel(status: string): string {
  switch (status.toUpperCase()) {
    case "FAILED":
      return "Fallido";
    case "PENDING":
      return "Pendiente";
    case "PROCESSING":
      return "Procesando";
    case "REINDEX_REQUIRED":
      return "Re-indexación pendiente";
    default:
      return status;
  }
}
