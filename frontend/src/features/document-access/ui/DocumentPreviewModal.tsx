import { useUiCapabilities } from "@/app/providers/UiCapabilitiesProvider.tsx";
import {
  formatLifecycleLabel,
  formatVersionBadge,
  lifecycleBadgeClass,
  normalizeLifecycleStatus,
  type LifecycleStatusCode,
} from "@/entities/document/lib/lifecycle.ts";
import type {
  DocumentContentView,
  DocumentItem,
  DocumentVersionItem,
} from "@/entities/document/model/types.ts";
import { SafeMarkdown } from "@/features/chat/ui/SafeMarkdown.tsx";
import {
  getDocumentContent,
  getDocumentPreview,
  isOfficeBinaryDocument,
  listDocumentVersions,
  resolveInitialViewerTab,
} from "@/features/document-access/api/document-access.api.ts";
import {
  renameDocumentTitle,
  reprocessDocument,
  updateDocumentLifecycle,
  updateDocumentMarkdown,
  uploadDocumentVersion,
} from "@/features/documents/api/document.api.ts";
import {
  emitDocumentRenamed,
  splitFilenameTitle,
  validateDocumentTitleInput,
} from "@/features/documents/lib/document-title.ts";
import {
  isSupportedDocumentFile,
  SUPPORTED_DOCUMENT_ACCEPT,
  SUPPORTED_DOCUMENT_FORMATS_LABEL,
} from "@/features/documents/lib/supported-formats.ts";
import type { MaybeClient } from "@/shared/api/types.ts";
import { ModalDialog } from "@/shared/components/ModalDialog.tsx";
import { toError } from "@/shared/lib/errors.ts";
import { formatDate } from "@/shared/utils/format.ts";
import {
  Download,
  ExternalLink,
  FileCode2,
  FileSpreadsheet,
  FileText,
  History,
  Pencil,
  RefreshCw,
  Save,
  Sparkles,
  Upload,
  X,
} from "@/shared/components/Icon";
import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";

type ViewerTab = "original" | "markdown" | "profile" | "versions";

interface OriginalPreviewState {
  url: string | null;
  contentType: string;
  filename: string;
  textContent: string | null;
  loading: boolean;
  error: string;
}

export function DocumentPreviewModal({
  document,
  documentAccessClient,
  documentClient,
  onClose,
  onDownload,
  onDocumentUpdated,
  onDocumentRenamed,
  onSelectDocument,
  allowManage = true,
  page,
  section,
  highlightText,
}: {
  document: DocumentItem | null;
  documentAccessClient: MaybeClient;
  documentClient: MaybeClient;
  onClose: () => void;
  onDownload: (document: DocumentItem) => void;
  onDocumentUpdated?: (createdDocument?: DocumentItem) => void | Promise<void>;
  onDocumentRenamed?: (documentId: string, filename: string) => void;
  onSelectDocument?: (document: DocumentItem) => void;
  allowManage?: boolean;
  page?: number | null;
  section?: string | null;
  highlightText?: string | null;
}) {
  const capabilities = useUiCapabilities();
  const [activeTab, setActiveTab] = useState<ViewerTab>("original");
  const [originalPreview, setOriginalPreview] = useState<OriginalPreviewState>({
    url: null,
    contentType: "",
    filename: "",
    textContent: null,
    loading: false,
    error: "",
  });
  const [contentData, setContentData] = useState<DocumentContentView | null>(
    null,
  );
  const [contentLoading, setContentLoading] = useState(false);
  const [contentError, setContentError] = useState("");
  const [isEditing, setIsEditing] = useState(false);
  const [draftMarkdown, setDraftMarkdown] = useState("");
  const [confirmReprocess, setConfirmReprocess] = useState(false);
  const [busyAction, setBusyAction] = useState<
    "" | "save" | "reprocess" | "lifecycle" | "uploadVersion" | "rename"
  >("");
  const [statusMessage, setStatusMessage] = useState("");
  const [actionError, setActionError] = useState("");
  const [isRenamingTitle, setIsRenamingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [renameError, setRenameError] = useState("");
  const [versions, setVersions] = useState<DocumentVersionItem[]>([]);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [versionsError, setVersionsError] = useState("");
  const [selectedLifecycle, setSelectedLifecycle] =
    useState<LifecycleStatusCode>("ACTIVE");
  const [lifecycleNote, setLifecycleNote] = useState("");
  const [versionFile, setVersionFile] = useState<File | null>(null);
  const [versionTargetLifecycle, setVersionTargetLifecycle] = useState<
    "ACTIVE" | "DRAFT"
  >("ACTIVE");
  const [newVersionNote, setNewVersionNote] = useState("");
  const versionFileInputRef = useRef<HTMLInputElement>(null);

  const loadContent = useCallback(
    async (docId: string) => {
      setContentLoading(true);
      setContentError("");
      try {
        const result = await getDocumentContent(documentAccessClient, docId);
        setContentData(result);
        setDraftMarkdown(result.markdown || "");
        setSelectedLifecycle(normalizeLifecycleStatus(result.lifecycleStatus));
        setLifecycleNote(result.versionNote || "");
        return result;
      } catch (caughtError) {
        setContentError(toError(caughtError).message);
        return null;
      } finally {
        setContentLoading(false);
      }
    },
    [documentAccessClient],
  );

  const loadVersions = useCallback(
    async (docId: string) => {
      setVersionsLoading(true);
      setVersionsError("");
      try {
        const response = await listDocumentVersions(
          documentAccessClient,
          docId,
        );
        setVersions(response.items);
        return response.items;
      } catch (caughtError) {
        setVersionsError(toError(caughtError).message);
        return [];
      } finally {
        setVersionsLoading(false);
      }
    },
    [documentAccessClient],
  );

  useEffect(() => {
    if (!document) return;

    let cancelled = false;
    let createdBlobUrl: string | null = null;
    const isOffice = isOfficeBinaryDocument(
      document.mimeType,
      document.filename,
    );

    setActiveTab(resolveInitialViewerTab(document.mimeType, document.filename));
    setIsEditing(false);
    setConfirmReprocess(false);
    setBusyAction("");
    setStatusMessage("");
    setActionError("");
    setIsRenamingTitle(false);
    setTitleDraft("");
    setRenameError("");
    setContentData(null);
    setDraftMarkdown("");
    setVersions([]);
    setVersionsError("");
    setSelectedLifecycle(normalizeLifecycleStatus(document.lifecycleStatus));
    setLifecycleNote(document.versionNote || "");
    setVersionFile(null);
    setVersionTargetLifecycle("ACTIVE");
    setNewVersionNote("");
    if (versionFileInputRef.current) {
      versionFileInputRef.current.value = "";
    }

    void loadContent(document.documentId);

    if (isOffice) {
      setOriginalPreview({
        url: null,
        contentType: document.mimeType || "",
        filename: document.filename,
        textContent: null,
        loading: false,
        error: "",
      });
    } else {
      setOriginalPreview({
        url: null,
        contentType: document.mimeType || "",
        filename: document.filename,
        textContent: null,
        loading: true,
        error: "",
      });

      getDocumentPreview(documentAccessClient, document)
        .then(async (result) => {
          createdBlobUrl = result.url;
          if (cancelled) {
            URL.revokeObjectURL(result.url);
            createdBlobUrl = null;
            return;
          }
          const mime = (result.contentType || document.mimeType || "")
            .split(";", 1)[0]
            .trim()
            .toLowerCase();
          const isText =
            mime.startsWith("text/") ||
            document.filename.toLowerCase().endsWith(".md") ||
            document.filename.toLowerCase().endsWith(".txt") ||
            document.filename.toLowerCase().endsWith(".csv");
          let textContent: string | null = null;
          if (isText && result.blob) {
            try {
              textContent = await result.blob.text();
            } catch {
              textContent = null;
            }
          }
          if (cancelled) {
            if (createdBlobUrl) {
              URL.revokeObjectURL(createdBlobUrl);
              createdBlobUrl = null;
            }
            return;
          }
          setOriginalPreview({
            url: result.url,
            contentType: mime,
            filename: result.filename || document.filename,
            textContent,
            loading: false,
            error: "",
          });
        })
        .catch((caughtError) => {
          if (cancelled) return;
          setOriginalPreview({
            url: null,
            contentType: document.mimeType || "",
            filename: document.filename,
            textContent: null,
            loading: false,
            error: toError(caughtError).message,
          });
        });
    }

    return () => {
      cancelled = true;
      if (createdBlobUrl) {
        URL.revokeObjectURL(createdBlobUrl);
      }
    };
  }, [document, documentAccessClient, loadContent]);

  useEffect(() => {
    if (!document || activeTab !== "versions") return;
    void loadVersions(document.documentId);
  }, [activeTab, document, loadVersions]);

  if (!document) return null;

  const effectiveMime = (
    originalPreview.contentType ||
    contentData?.mimeType ||
    document.mimeType ||
    ""
  )
    .split(";", 1)[0]
    .trim()
    .toLowerCase();
  const isOffice = isOfficeBinaryDocument(effectiveMime, document.filename);
  const isPdf =
    effectiveMime === "application/pdf" ||
    document.filename.toLowerCase().endsWith(".pdf");
  const isImage = effectiveMime.startsWith("image/");
  const isMarkdownOriginal =
    effectiveMime === "text/markdown" ||
    document.filename.toLowerCase().endsWith(".md");
  const isPlainTextOriginal =
    effectiveMime === "text/plain" ||
    effectiveMime === "text/csv" ||
    document.filename.toLowerCase().endsWith(".txt") ||
    document.filename.toLowerCase().endsWith(".csv");
  const embedSrc =
    isPdf && originalPreview.url && page && page > 0
      ? `${originalPreview.url.split("#")[0]}#page=${page}`
      : originalPreview.url;
  const allowDownload =
    capabilities.canDownloadDocuments &&
    (contentData ? contentData.allowDownload : true);
  const canManage =
    !capabilities.simulatingUserView &&
    allowManage !== false &&
    Boolean(contentData?.canManage);
  const displayedFilename =
    originalPreview.filename || contentData?.filename || document.filename;
  const { extension: lockedExtension } = splitFilenameTitle(displayedFilename);
  const effectiveLifecycle = normalizeLifecycleStatus(
    contentData?.lifecycleStatus || document.lifecycleStatus,
  );
  const effectiveVersionNumber =
    contentData?.versionNumber ?? document.versionNumber ?? 1;
  const effectiveStatus = (
    contentData?.status ||
    document.status ||
    "PROCESSED"
  ).toUpperCase();

  function handleStartRename() {
    const { baseName } = splitFilenameTitle(displayedFilename);
    setTitleDraft(baseName);
    setRenameError("");
    setIsRenamingTitle(true);
  }

  async function handleSaveRename(event: FormEvent) {
    event.preventDefault();
    if (!document || busyAction) return;
    const validation = validateDocumentTitleInput(
      titleDraft,
      displayedFilename,
    );
    if (!validation.ok) {
      setRenameError(validation.error);
      return;
    }
    setBusyAction("rename");
    setRenameError("");
    try {
      const updated = await renameDocumentTitle(
        documentClient,
        document.documentId,
        titleDraft,
      );
      setOriginalPreview((current) => ({
        ...current,
        filename: updated.filename,
      }));
      setContentData((current) =>
        current ? { ...current, filename: updated.filename } : current,
      );
      setIsRenamingTitle(false);
      emitDocumentRenamed(document.documentId, updated.filename);
      onDocumentRenamed?.(document.documentId, updated.filename);
      await onDocumentUpdated?.();
    } catch (caughtError) {
      setRenameError(toError(caughtError).message);
    } finally {
      setBusyAction("");
    }
  }

  async function handleSaveMarkdown() {
    if (!document || busyAction) return;
    const trimmed = draftMarkdown.trim();
    if (!trimmed) {
      setActionError("El contenido Markdown no puede estar vacío.");
      return;
    }
    setBusyAction("save");
    setActionError("");
    setStatusMessage("");
    try {
      await updateDocumentMarkdown(
        documentClient,
        document.documentId,
        trimmed,
      );
      await loadContent(document.documentId);
      setIsEditing(false);
      setStatusMessage(
        "Markdown actualizado, fragmentos re-indexados y ficha regenerada correctamente.",
      );
      await onDocumentUpdated?.();
    } catch (caughtError) {
      setActionError(toError(caughtError).message);
    } finally {
      setBusyAction("");
    }
  }

  async function handleReprocessFromOriginal() {
    if (!document || busyAction) return;
    if (contentData?.markdownEditedManually && !confirmReprocess) {
      setConfirmReprocess(true);
      return;
    }
    setConfirmReprocess(false);
    setBusyAction("reprocess");
    setActionError("");
    setStatusMessage("");
    try {
      await reprocessDocument(documentClient, document.documentId);
      await loadContent(document.documentId);
      setIsEditing(false);
      setStatusMessage(
        "Documento re-procesado desde el archivo original y re-indexado correctamente.",
      );
      await onDocumentUpdated?.();
    } catch (caughtError) {
      setActionError(toError(caughtError).message);
    } finally {
      setBusyAction("");
    }
  }

  async function handleUpdateLifecycle(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!document || busyAction) return;
    if (selectedLifecycle === "ACTIVE" && effectiveStatus !== "PROCESSED") {
      setActionError(
        "Solo puedes marcar como Vigente un documento que haya terminado su procesamiento.",
      );
      return;
    }
    setBusyAction("lifecycle");
    setActionError("");
    setStatusMessage("");
    try {
      const updated = await updateDocumentLifecycle(
        documentClient,
        document.documentId,
        {
          lifecycleStatus: selectedLifecycle,
          versionNote: lifecycleNote,
        },
      );
      await Promise.all([
        loadContent(document.documentId),
        loadVersions(document.documentId),
      ]);
      const demotedNote =
        updated.demotedDocumentIds.length > 0
          ? " La versión vigente anterior pasó automáticamente a Obsoleto."
          : "";
      setStatusMessage(
        `Vigencia actualizada a ${formatLifecycleLabel(updated.lifecycleStatus)}.${demotedNote}`,
      );
      await onDocumentUpdated?.();
    } catch (caughtError) {
      setActionError(toError(caughtError).message);
    } finally {
      setBusyAction("");
    }
  }

  async function handleUploadNewVersion(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!document || busyAction) return;
    if (!versionFile) {
      setActionError("Selecciona un archivo para crear la nueva versión.");
      return;
    }
    if (!isSupportedDocumentFile(versionFile)) {
      setActionError(
        `Formato no soportado para «${versionFile.name}». Usa ${SUPPORTED_DOCUMENT_FORMATS_LABEL}.`,
      );
      return;
    }
    setBusyAction("uploadVersion");
    setActionError("");
    setStatusMessage("");
    try {
      const created = await uploadDocumentVersion(
        documentClient,
        document.documentId,
        {
          file: versionFile,
          targetLifecycle: versionTargetLifecycle,
          versionNote: newVersionNote,
        },
      );
      setVersionFile(null);
      setNewVersionNote("");
      if (versionFileInputRef.current) {
        versionFileInputRef.current.value = "";
      }
      const nextDocItem: DocumentItem = {
        documentId: created.documentId,
        filename: created.filename,
        status: created.status,
        mimeType: created.mimeType,
        lifecycleStatus: created.lifecycleStatus,
        versionGroupId: created.versionGroupId,
        versionNumber: created.versionNumber,
        supersedesDocumentId: created.supersedesDocumentId,
        versionNote: created.versionNote,
      };
      await onDocumentUpdated?.(nextDocItem);
      if (created.status.toUpperCase() === "PROCESSED") {
        setStatusMessage(
          `Versión v${created.versionNumber} creada en estado ${formatLifecycleLabel(created.lifecycleStatus)}.`,
        );
        if (onSelectDocument) {
          onSelectDocument(nextDocItem);
        } else {
          await loadVersions(document.documentId);
        }
      } else {
        await loadVersions(document.documentId);
        setActionError(
          `La versión v${created.versionNumber} se registró en Borrador con estado ${created.status}. La versión vigente anterior permaneció intacta.`,
        );
      }
    } catch (caughtError) {
      setActionError(toError(caughtError).message);
      await loadVersions(document.documentId);
    } finally {
      setBusyAction("");
    }
  }

  return (
    <div className="document-preview-backdrop" role="presentation">
      <ModalDialog
        className="document-preview-modal"
        aria-label="Visor documental"
        onClose={onClose}
      >
        <header className="document-preview-header">
          <div className="document-preview-title-wrap">
            <p className="document-preview-eyebrow-row">
              <span>
                Visor documental
                {page ? ` · Página ${page}` : ""}
                {section ? ` · ${section}` : ""}
              </span>
              <span className={lifecycleBadgeClass(effectiveLifecycle)}>
                {formatVersionBadge(effectiveVersionNumber, effectiveLifecycle)}
              </span>
            </p>
            {isRenamingTitle ? (
              <form
                className="document-preview-rename-form"
                onSubmit={(event) => void handleSaveRename(event)}
              >
                <div className="document-preview-rename-row">
                  <input
                    type="text"
                    className="document-preview-rename-input"
                    aria-label="Nuevo título del documento"
                    value={titleDraft}
                    autoFocus
                    disabled={busyAction === "rename"}
                    onChange={(event) => {
                      setTitleDraft(event.target.value);
                      setRenameError("");
                    }}
                    onKeyDown={(event) => {
                      if (event.key === "Escape") {
                        event.preventDefault();
                        event.stopPropagation();
                        setIsRenamingTitle(false);
                        setRenameError("");
                      }
                    }}
                  />
                  {lockedExtension ? (
                    <span
                      className="document-preview-rename-ext"
                      title="La extensión original se conserva automáticamente"
                    >
                      {lockedExtension}
                    </span>
                  ) : null}
                  <button
                    type="submit"
                    className="action-button-primary document-preview-rename-btn"
                    disabled={busyAction === "rename" || !titleDraft.trim()}
                  >
                    <Save size={14} aria-hidden="true" />
                    {busyAction === "rename" ? "Guardando…" : "Guardar"}
                  </button>
                  <button
                    type="button"
                    className="action-button-secondary document-preview-rename-btn"
                    disabled={busyAction === "rename"}
                    onClick={() => {
                      setIsRenamingTitle(false);
                      setRenameError("");
                    }}
                  >
                    Cancelar
                  </button>
                </div>
                {renameError ? (
                  <p className="document-preview-rename-error" role="alert">
                    {renameError}
                  </p>
                ) : null}
              </form>
            ) : (
              <div className="document-preview-heading-row">
                <h3>{displayedFilename}</h3>
                {canManage ? (
                  <button
                    type="button"
                    className="icon-action-button document-preview-rename-trigger"
                    onClick={handleStartRename}
                    aria-label="Renombrar documento"
                    title="Renombrar documento"
                  >
                    <Pencil size={15} aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            )}
          </div>
          <div className="document-preview-actions">
            {isPdf && embedSrc ? (
              <a
                className="icon-action-button"
                href={embedSrc}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Abrir PDF en nueva pestaña"
                title="Abrir PDF en nueva pestaña"
              >
                <ExternalLink size={18} />
              </a>
            ) : null}
            {allowDownload ? (
              <button
                className="icon-action-button"
                type="button"
                onClick={() => onDownload(document)}
                aria-label="Descargar original"
                title="Descargar original"
              >
                <Download size={18} />
              </button>
            ) : null}
            <button
              className="icon-action-button"
              type="button"
              onClick={onClose}
              aria-label="Cerrar vista previa"
              title="Cerrar vista previa"
            >
              <X size={18} />
            </button>
          </div>
        </header>

        <nav
          className="document-preview-tabs"
          role="tablist"
          aria-label="Vistas del documento"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "original"}
            className={`document-preview-tab ${activeTab === "original" ? "active" : ""}`}
            onClick={() => setActiveTab("original")}
          >
            <FileText size={15} />
            <span>Documento original</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "markdown"}
            className={`document-preview-tab ${activeTab === "markdown" ? "active" : ""}`}
            onClick={() => setActiveTab("markdown")}
          >
            <FileCode2 size={15} />
            <span>Texto indexado (Markdown)</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "profile"}
            className={`document-preview-tab ${activeTab === "profile" ? "active" : ""}`}
            onClick={() => setActiveTab("profile")}
          >
            <Sparkles size={15} />
            <span>Ficha documental</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "versions"}
            className={`document-preview-tab ${activeTab === "versions" ? "active" : ""}`}
            onClick={() => {
              setActionError("");
              setStatusMessage("");
              setActiveTab("versions");
            }}
          >
            <History size={15} />
            <span>Versiones y vigencia</span>
          </button>
        </nav>

        {highlightText ? (
          <aside
            className="document-preview-citation"
            aria-label="Fragmento citado"
          >
            <strong>Fragmento citado:</strong> {highlightText}
          </aside>
        ) : null}

        <div className="document-preview-body">
          {activeTab === "original" && (
            <div className="document-preview-tab-panel" role="tabpanel">
              {isOffice ? (
                <div className="document-preview-office-card">
                  <FileSpreadsheet size={40} aria-hidden="true" />
                  <h4>Archivo Office conservado intacto</h4>
                  <p>
                    Los formatos Office (.docx, .xlsx, .pptx) se convierten a
                    Markdown estructurado para su lectura, búsqueda e
                    indexación. El archivo original permanece intacto para
                    descarga directa.
                  </p>
                  <div className="document-preview-office-actions">
                    <button
                      type="button"
                      className="action-button-secondary"
                      onClick={() => setActiveTab("markdown")}
                    >
                      <FileCode2 size={15} /> Ver texto indexado (Markdown)
                    </button>
                    {allowDownload ? (
                      <button
                        type="button"
                        className="action-button-primary"
                        onClick={() => onDownload(document)}
                      >
                        <Download size={15} /> Descargar original
                      </button>
                    ) : null}
                  </div>
                </div>
              ) : originalPreview.loading ? (
                <div className="document-preview-empty">
                  Cargando documento original…
                </div>
              ) : originalPreview.error ? (
                <div className="document-preview-empty">
                  <p>{originalPreview.error}</p>
                  {allowDownload ? (
                    <button
                      type="button"
                      className="action-button-secondary"
                      onClick={() => onDownload(document)}
                    >
                      <Download size={15} /> Descargar original
                    </button>
                  ) : null}
                </div>
              ) : isPdf && embedSrc ? (
                <object
                  data={embedSrc}
                  type="application/pdf"
                  className="document-preview-frame"
                  aria-label={document.filename}
                >
                  <div className="document-preview-empty">
                    <p>
                      Tu navegador no pudo incrustar el visor PDF dentro de esta
                      ventana. Puedes abrirlo directamente en una pestaña nueva
                      o descargarlo.
                    </p>
                    <div className="document-preview-office-actions">
                      <a
                        className="action-button-secondary"
                        href={embedSrc}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        <ExternalLink size={15} /> Abrir en nueva pestaña
                      </a>
                      {allowDownload ? (
                        <button
                          type="button"
                          className="action-button-primary"
                          onClick={() => onDownload(document)}
                        >
                          <Download size={15} /> Descargar original
                        </button>
                      ) : null}
                    </div>
                  </div>
                </object>
              ) : isImage && originalPreview.url ? (
                <div className="document-preview-image-wrap">
                  <img
                    src={originalPreview.url}
                    alt={document.filename}
                    className="document-preview-image"
                  />
                </div>
              ) : isMarkdownOriginal ? (
                <div className="document-preview-markdown-pane">
                  <SafeMarkdown
                    content={
                      originalPreview.textContent || contentData?.markdown || ""
                    }
                  />
                </div>
              ) : isPlainTextOriginal ? (
                <pre className="document-preview-raw-text">
                  {originalPreview.textContent || contentData?.content || ""}
                </pre>
              ) : (
                <div className="document-preview-empty">
                  <p>
                    Este formato no admite vista previa incrustada. Puedes
                    descargarlo o revisar el texto indexado en la siguiente
                    pestaña.
                  </p>
                  {allowDownload ? (
                    <button
                      type="button"
                      className="action-button-primary"
                      onClick={() => onDownload(document)}
                    >
                      <Download size={15} /> Descargar original
                    </button>
                  ) : null}
                </div>
              )}
            </div>
          )}

          {activeTab === "markdown" && (
            <div
              className="document-preview-tab-panel document-preview-markdown-container"
              role="tabpanel"
            >
              <div className="document-preview-markdown-toolbar">
                <div className="document-preview-meta-pills">
                  {contentData ? (
                    <>
                      <span className="document-preview-pill">
                        {contentData.chunkCount}{" "}
                        {contentData.chunkCount === 1
                          ? "fragmento indexado"
                          : "fragmentos indexados"}
                      </span>
                      {contentData.markdownEditedManually ? (
                        <span className="document-preview-pill accent">
                          Editado manualmente
                        </span>
                      ) : null}
                      {contentData.markdownUpdatedAt ? (
                        <span className="document-preview-meta-date">
                          Actualizado:{" "}
                          {formatDate(contentData.markdownUpdatedAt)}
                        </span>
                      ) : null}
                    </>
                  ) : null}
                </div>

                {canManage ? (
                  <div className="document-preview-toolbar-actions">
                    {!isEditing ? (
                      <>
                        <button
                          type="button"
                          className="action-button-secondary"
                          disabled={Boolean(busyAction) || contentLoading}
                          onClick={() => {
                            setDraftMarkdown(contentData?.markdown || "");
                            setIsEditing(true);
                            setConfirmReprocess(false);
                            setActionError("");
                            setStatusMessage("");
                          }}
                        >
                          <Pencil size={14} /> Editar y re-indexar
                        </button>
                        <button
                          type="button"
                          className="action-button-secondary"
                          disabled={Boolean(busyAction) || contentLoading}
                          onClick={handleReprocessFromOriginal}
                        >
                          <RefreshCw size={14} />{" "}
                          {busyAction === "reprocess"
                            ? "Re-procesando desde original…"
                            : "Re-procesar desde original"}
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          className="action-button-secondary"
                          disabled={Boolean(busyAction)}
                          onClick={() => {
                            setIsEditing(false);
                            setDraftMarkdown(contentData?.markdown || "");
                            setActionError("");
                          }}
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          className="action-button-primary"
                          disabled={
                            Boolean(busyAction) || !draftMarkdown.trim()
                          }
                          onClick={handleSaveMarkdown}
                        >
                          <Save size={14} />{" "}
                          {busyAction === "save"
                            ? "Guardando y re-indexando…"
                            : "Guardar y re-indexar"}
                        </button>
                      </>
                    )}
                  </div>
                ) : null}
              </div>

              {confirmReprocess ? (
                <div
                  className="document-preview-banner warning"
                  role="alertdialog"
                  aria-label="Confirmar re-procesamiento"
                >
                  <div>
                    <strong>Este documento tiene ediciones manuales.</strong>{" "}
                    Re-procesar desde el archivo original reemplazará el
                    Markdown curado usando el nivel activo en Configuración IA.
                  </div>
                  <div className="document-preview-banner-actions">
                    <button
                      type="button"
                      className="action-button-secondary"
                      disabled={Boolean(busyAction)}
                      onClick={() => setConfirmReprocess(false)}
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      className="action-button-primary"
                      disabled={Boolean(busyAction)}
                      onClick={handleReprocessFromOriginal}
                    >
                      Confirmar re-procesamiento
                    </button>
                  </div>
                </div>
              ) : null}

              {contentData?.markdownIsFallback && !isEditing ? (
                <div className="document-preview-banner info" role="status">
                  Este texto se reconstruyó desde fragmentos de una indexación
                  anterior. Si deseas obtener el Markdown completo del archivo
                  original, usa <strong>Re-procesar desde original</strong>.
                </div>
              ) : null}

              {statusMessage ? (
                <div className="document-preview-banner ok" role="status">
                  {statusMessage}
                </div>
              ) : null}

              {actionError || contentError ? (
                <div className="document-preview-banner error" role="alert">
                  {actionError || contentError}
                </div>
              ) : null}

              {contentLoading && !contentData ? (
                <div className="document-preview-empty">
                  Cargando texto indexado…
                </div>
              ) : isEditing ? (
                <div className="document-preview-editor-wrap">
                  <textarea
                    className="document-preview-editor"
                    aria-label="Editor de texto indexado en Markdown"
                    value={draftMarkdown}
                    disabled={Boolean(busyAction)}
                    onChange={(event) => setDraftMarkdown(event.target.value)}
                    spellCheck={false}
                  />
                  <div className="document-preview-editor-footer">
                    <span>
                      {draftMarkdown.length.toLocaleString("es-ES")} caracteres
                    </span>
                    <span>
                      El archivo original permanece intacto; solo se actualizará
                      el índice vectorial y la ficha documental.
                    </span>
                  </div>
                </div>
              ) : contentData?.markdown ? (
                <div className="document-preview-markdown-pane">
                  <SafeMarkdown content={contentData.markdown} />
                </div>
              ) : (
                <div className="document-preview-empty">
                  {contentData?.processingError ? (
                    <p>{contentData.processingError}</p>
                  ) : (
                    <p>
                      Este documento aún no cuenta con texto indexado
                      disponible.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {activeTab === "profile" && (
            <div
              className="document-preview-tab-panel document-preview-profile-pane"
              role="tabpanel"
            >
              {contentLoading && !contentData ? (
                <div className="document-preview-empty">
                  Cargando ficha documental…
                </div>
              ) : contentData?.documentProfile ? (
                <article className="document-preview-profile">
                  <div className="document-preview-profile-header">
                    <div>
                      <span className="document-preview-pill accent">
                        {contentData.documentProfile.documentType}
                      </span>
                      <h4>{contentData.documentProfile.officialTitle}</h4>
                    </div>
                  </div>

                  {contentData.documentProfile.executiveSummary ? (
                    <section className="document-preview-profile-section">
                      <h5>Resumen ejecutivo</h5>
                      <p>{contentData.documentProfile.executiveSummary}</p>
                    </section>
                  ) : null}

                  {contentData.documentProfile.keyAttributes.length > 0 ? (
                    <section className="document-preview-profile-section">
                      <h5>Atributos clave</h5>
                      <dl className="document-preview-profile-attrs">
                        {contentData.documentProfile.keyAttributes.map(
                          (attr) => (
                            <div
                              className="document-preview-profile-attr-row"
                              key={`${attr.label}-${attr.value}`}
                            >
                              <dt>{attr.label}</dt>
                              <dd>{attr.value}</dd>
                            </div>
                          ),
                        )}
                      </dl>
                    </section>
                  ) : null}

                  {contentData.documentProfile.mainSections.length > 0 ? (
                    <section className="document-preview-profile-section">
                      <h5>Secciones principales</h5>
                      <ol className="document-preview-profile-sections-list">
                        {contentData.documentProfile.mainSections.map(
                          (item, index) => (
                            <li key={`${index}-${item}`}>{item}</li>
                          ),
                        )}
                      </ol>
                    </section>
                  ) : null}
                </article>
              ) : (
                <div className="document-preview-empty">
                  <p>
                    Aún no se ha generado una ficha documental estructurada para
                    este archivo.
                  </p>
                  {canManage ? (
                    <p>
                      Puedes generarla desde la pestaña{" "}
                      <strong>Texto indexado (Markdown)</strong> usando{" "}
                      <strong>Re-procesar desde original</strong>.
                    </p>
                  ) : null}
                </div>
              )}
            </div>
          )}

          {activeTab === "versions" && (
            <div
              className="document-preview-tab-panel document-preview-versions-pane"
              role="tabpanel"
            >
              {statusMessage ? (
                <div className="document-preview-banner ok" role="status">
                  {statusMessage}
                </div>
              ) : null}

              {actionError || versionsError ? (
                <div className="document-preview-banner error" role="alert">
                  {actionError || versionsError}
                </div>
              ) : null}

              {canManage ? (
                <div className="document-versions-admin-grid">
                  <form
                    className="document-versions-card"
                    onSubmit={handleUpdateLifecycle}
                  >
                    <h4>Estado de vigencia</h4>
                    <p className="document-versions-hint">
                      Solo los documentos en estado <strong>Vigente</strong> se
                      incluyen automáticamente en el chat global («Todos los
                      documentos»). Al marcar esta versión como Vigente, la
                      versión vigente previa de la serie pasará a Obsoleto.
                    </p>
                    <label className="document-versions-field">
                      <span>Vigencia de v{effectiveVersionNumber}</span>
                      <select
                        aria-label="Estado de vigencia del documento"
                        value={selectedLifecycle}
                        disabled={Boolean(busyAction)}
                        onChange={(event) =>
                          setSelectedLifecycle(
                            normalizeLifecycleStatus(event.target.value),
                          )
                        }
                      >
                        <option value="ACTIVE">Vigente</option>
                        <option value="DRAFT">Borrador</option>
                        <option value="SUPERSEDED">Obsoleto</option>
                      </select>
                    </label>
                    <label className="document-versions-field">
                      <span>Nota de control de cambios (opcional)</span>
                      <input
                        type="text"
                        maxLength={500}
                        placeholder="Ej. Aprobado en revisión trimestral"
                        value={lifecycleNote}
                        disabled={Boolean(busyAction)}
                        onChange={(event) =>
                          setLifecycleNote(event.target.value)
                        }
                      />
                    </label>
                    <div className="document-versions-card-actions">
                      <button
                        type="submit"
                        className="action-button-primary"
                        disabled={Boolean(busyAction)}
                      >
                        <Save size={14} />{" "}
                        {busyAction === "lifecycle"
                          ? "Guardando vigencia…"
                          : "Guardar vigencia"}
                      </button>
                    </div>
                  </form>

                  <form
                    className="document-versions-card"
                    onSubmit={handleUploadNewVersion}
                  >
                    <h4>Subir nueva versión</h4>
                    <p className="document-versions-hint">
                      Sube un archivo actualizado (
                      {SUPPORTED_DOCUMENT_FORMATS_LABEL}
                      ). Si la nueva versión falla durante la extracción, la
                      versión vigente actual permanecerá intacta y operativa.
                    </p>
                    <label className="document-versions-field">
                      <span>Archivo de nueva versión</span>
                      <input
                        ref={versionFileInputRef}
                        type="file"
                        accept={SUPPORTED_DOCUMENT_ACCEPT}
                        disabled={Boolean(busyAction)}
                        onChange={(event) =>
                          setVersionFile(event.target.files?.[0] || null)
                        }
                      />
                    </label>
                    <label className="document-versions-field">
                      <span>Estado al completar procesamiento</span>
                      <select
                        aria-label="Estado inicial de la nueva versión"
                        value={versionTargetLifecycle}
                        disabled={Boolean(busyAction)}
                        onChange={(event) =>
                          setVersionTargetLifecycle(
                            event.target.value === "DRAFT" ? "DRAFT" : "ACTIVE",
                          )
                        }
                      >
                        <option value="ACTIVE">
                          Publicar como Vigente (reemplaza la vigente actual)
                        </option>
                        <option value="DRAFT">
                          Guardar como Borrador (sin reemplazar la vigente)
                        </option>
                      </select>
                    </label>
                    <label className="document-versions-field">
                      <span>Nota de cambio (opcional)</span>
                      <input
                        type="text"
                        maxLength={500}
                        placeholder="Ej. Actualización de plazos y condiciones"
                        value={newVersionNote}
                        disabled={Boolean(busyAction)}
                        onChange={(event) =>
                          setNewVersionNote(event.target.value)
                        }
                      />
                    </label>
                    <div className="document-versions-card-actions">
                      <button
                        type="submit"
                        className="action-button-primary"
                        disabled={Boolean(busyAction) || !versionFile}
                      >
                        <Upload size={14} />{" "}
                        {busyAction === "uploadVersion"
                          ? "Procesando nueva versión…"
                          : "Subir nueva versión"}
                      </button>
                    </div>
                  </form>
                </div>
              ) : null}

              <section className="document-versions-timeline-section">
                <div className="document-versions-timeline-header">
                  <h4>Línea de tiempo de versiones</h4>
                  <span className="document-preview-pill">
                    {versions.length}{" "}
                    {versions.length === 1 ? "versión" : "versiones"}
                  </span>
                </div>

                {versionsLoading && !versions.length ? (
                  <div className="document-preview-empty">
                    Cargando historial de versiones…
                  </div>
                ) : versions.length > 0 ? (
                  <ol className="document-versions-timeline">
                    {versions.map((item) => (
                      <li
                        key={item.documentId}
                        className={`document-version-row ${item.isCurrent ? "is-current" : ""}`}
                      >
                        <div className="document-version-main">
                          <div className="document-version-title-line">
                            <span
                              className={lifecycleBadgeClass(
                                item.lifecycleStatus,
                              )}
                            >
                              {formatVersionBadge(
                                item.versionNumber,
                                item.lifecycleStatus,
                              )}
                            </span>
                            <strong>{item.filename}</strong>
                            {item.isCurrent ? (
                              <span className="document-preview-pill accent">
                                Abierta
                              </span>
                            ) : null}
                            {item.status.toUpperCase() !== "PROCESSED" ? (
                              <span className="document-preview-pill">
                                {(
                                  {
                                    PENDING: "Pendiente",
                                    PROCESSING: "Procesando",
                                    FAILED: "Con error",
                                    REINDEX_REQUIRED:
                                      "Requiere reprocesamiento",
                                  } as Record<string, string>
                                )[item.status.toUpperCase()] || item.status}
                              </span>
                            ) : null}
                          </div>
                          {item.versionNote ? (
                            <p className="document-version-note">
                              {item.versionNote}
                            </p>
                          ) : null}
                          <span className="document-version-date">
                            Actualizado:{" "}
                            {item.updatedAt
                              ? formatDate(item.updatedAt)
                              : "Reciente"}
                          </span>
                        </div>
                        {!item.isCurrent && onSelectDocument ? (
                          <button
                            type="button"
                            className="action-button-secondary"
                            disabled={Boolean(busyAction)}
                            onClick={() =>
                              onSelectDocument({
                                documentId: item.documentId,
                                filename: item.filename,
                                mimeType: item.mimeType,
                                status: item.status,
                                lifecycleStatus: item.lifecycleStatus,
                                versionGroupId: item.versionGroupId,
                                versionNumber: item.versionNumber,
                                supersedesDocumentId: item.supersedesDocumentId,
                                versionNote: item.versionNote,
                                createdAt: item.createdAt,
                                updatedAt: item.updatedAt,
                                processedAt: item.processedAt,
                              })
                            }
                          >
                            Abrir v{item.versionNumber}
                          </button>
                        ) : null}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <div className="document-preview-empty">
                    Este documento cuenta únicamente con su versión inicial.
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </ModalDialog>
    </div>
  );
}
