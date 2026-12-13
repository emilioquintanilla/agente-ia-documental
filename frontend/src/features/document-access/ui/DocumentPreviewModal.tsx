import type {
  DocumentContentView,
  DocumentItem,
} from "@/entities/document/model/types.ts";
import { SafeMarkdown } from "@/features/chat/ui/SafeMarkdown.tsx";
import {
  getDocumentContent,
  getDocumentPreview,
  isOfficeBinaryDocument,
  resolveInitialViewerTab,
} from "@/features/document-access/api/document-access.api.ts";
import {
  reprocessDocument,
  updateDocumentMarkdown,
} from "@/features/documents/api/document.api.ts";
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
  Pencil,
  RefreshCw,
  Save,
  Sparkles,
  X,
} from "lucide-react";
import { useCallback, useEffect, useState } from "react";

type ViewerTab = "original" | "markdown" | "profile";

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
  page,
  section,
  highlightText,
}: {
  document: DocumentItem | null;
  documentAccessClient: MaybeClient;
  documentClient: MaybeClient;
  onClose: () => void;
  onDownload: (document: DocumentItem) => void;
  onDocumentUpdated?: () => void | Promise<void>;
  page?: number | null;
  section?: string | null;
  highlightText?: string | null;
}) {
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
  const [busyAction, setBusyAction] = useState<"" | "save" | "reprocess">("");
  const [statusMessage, setStatusMessage] = useState("");
  const [actionError, setActionError] = useState("");

  const loadContent = useCallback(
    async (docId: string) => {
      setContentLoading(true);
      setContentError("");
      try {
        const result = await getDocumentContent(documentAccessClient, docId);
        setContentData(result);
        setDraftMarkdown(result.markdown || "");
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
    setContentData(null);
    setDraftMarkdown("");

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
  const allowDownload = contentData ? contentData.allowDownload : true;
  const canManage = Boolean(contentData?.canManage);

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

  return (
    <div className="document-preview-backdrop" role="presentation">
      <ModalDialog
        className="document-preview-modal"
        aria-label="Visor documental"
        onClose={onClose}
      >
        <header className="document-preview-header">
          <div className="document-preview-title-wrap">
            <p>
              Visor documental
              {page ? ` · Página ${page}` : ""}
              {section ? ` · ${section}` : ""}
            </p>
            <h3>{originalPreview.filename || document.filename}</h3>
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
                        {contentData.chunkCount} fragmentos indexados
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
        </div>
      </ModalDialog>
    </div>
  );
}
