import { useAuthContext } from "@/app/providers/AuthProvider.tsx";
import type { PageProps } from "@/app/router/useAppRouter.ts";
import { appRoutes } from "@/app/router/routes.ts";
import {
  formatVersionBadge,
  lifecycleBadgeClass,
} from "@/entities/document/lib/lifecycle.ts";
import { askExistingDocuments } from "@/features/chat/api/chat.api.ts";
import { SafeMarkdown } from "@/features/chat/ui/SafeMarkdown.tsx";
import { searchDocuments } from "@/features/document-search/api/document-search.api.ts";
import {
  DOCUMENT_RENAMED_EVENT,
  type DocumentRenamedDetail,
} from "@/features/documents/lib/document-title.ts";
import type { Source } from "@/entities/conversation/model/types.ts";
import {
  cancelStudioJob,
  createStudioArtifact,
  deleteStudioArtifact,
  getStudioArtifact,
  listStudioArtifacts,
  listStudioJobs,
  retryStudioJob,
  type StudioArtifactRecord,
  type StudioJobRecord,
} from "@/features/studio/api/studio.api.ts";
import { triggerSafeFileDownload } from "@/features/studio/studioExport.ts";
import { Button } from "@/shared/components/Button/Button.tsx";
import { PageHeader } from "@/shared/components/PageHeader/PageHeader.tsx";
import { useSidebarState } from "@/shared/hooks/useSidebarState.ts";
import { AppShell } from "@/shared/layouts/AppShell.tsx";
import { toError } from "@/shared/lib/errors.ts";
import { Sidebar } from "@/widgets/Sidebar/Sidebar.tsx";
import {
  BookOpenCheck,
  Check,
  Copy,
  Download,
  Eye,
  FileText,
  ListChecks,
  Pencil,
  RefreshCw,
  Save,
  Sparkles,
  Table2,
  Trash2,
} from "@/shared/components/Icon";
import { useCallback, useEffect, useMemo, useState } from "react";

const DELIVERABLE_TEMPLATES = [
  {
    id: "summary.executive",
    label: "Resumen ejecutivo",
    description: "Síntesis ejecutiva clara con citas verificadas.",
    prompt:
      "Genera un resumen ejecutivo estructurado en Markdown citando exclusivamente [Fuente N] de los documentos seleccionados.",
    icon: Sparkles,
  },
  {
    id: "report.technical",
    label: "Informe estructurado / Minuta / FAQ",
    description:
      "Documento organizado con hallazgos clave, decisiones y puntos pendientes.",
    prompt:
      "Redacta un informe estructurado con hallazgos, decisiones y vacíos explícitos citando [Fuente N].",
    icon: FileText,
  },
  {
    id: "evidence_table",
    label: "Tabla comparativa con evidencia (+ CSV)",
    description:
      "Matriz comparativa de datos clave con referencia por celda y exportación CSV.",
    prompt:
      "Extrae una tabla comparativa en formato Markdown con indicadores, valores exactos y procedencia [Fuente N] sin inventar cifras.",
    icon: Table2,
  },
  {
    id: "proposed_tasks",
    label: "Plan de acciones propuestas",
    description:
      "Lista de acciones concretas extraídas para revisión humana antes de ejecutarse.",
    prompt:
      "Propón una lista de acciones concretas basadas en los documentos citando [Fuente N] para revisión humana.",
    icon: ListChecks,
  },
] as const;

const TEMPLATE_LABELS: Record<string, string> = Object.fromEntries(
  DELIVERABLE_TEMPLATES.map((item) => [item.id, item.label]),
);

const JOB_STATUS_LABELS: Record<string, string> = {
  PENDING: "Pendiente",
  RUNNING: "En proceso",
  COMPLETED: "Completado",
  FAILED: "Con error",
  CANCELLED: "Cancelado",
};

function sanitizeCsvCell(value: string): string {
  const trimmed = value.trim();
  const neutralized = /^[=+\-@\t\r]/.test(trimmed) ? `'${trimmed}` : trimmed;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

function extractMarkdownTableCsv(markdown: string): string | null {
  const lines = markdown.split(/\r?\n/);
  const rows: string[][] = [];
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line.startsWith("|") || !line.endsWith("|")) {
      if (rows.length >= 2) break;
      continue;
    }
    const cells = line
      .slice(1, -1)
      .split("|")
      .map((cell) => cell.trim());
    if (cells.length === 0) continue;
    const isSeparator = cells.every((cell) => /^:?-{3,}:?$/.test(cell));
    if (isSeparator) continue;
    rows.push(cells);
  }
  if (rows.length < 2) return null;
  return rows.map((row) => row.map(sanitizeCsvCell).join(",")).join("\n");
}

interface SelectableDoc {
  documentId: string;
  filename: string;
  status: string;
  lifecycleStatus: string;
  versionNumber: number;
}

export function StudioPage({ onNavigate }: PageProps) {
  const {
    currentUser,
    logout,
    documentSearchClient,
    chatClient,
    studioClient,
  } = useAuthContext();
  const [sidebarOpen, setSidebarOpen] = useSidebarState();
  const [highlightedArtifactId] = useState<string | null>(() => {
    if (typeof window === "undefined") return null;
    return new URLSearchParams(window.location.search).get("artifact");
  });
  const [activeTab, setActiveTab] = useState<"generate" | "artifacts">(() =>
    highlightedArtifactId ? "artifacts" : "generate",
  );
  const [selectedTemplate, setSelectedTemplate] =
    useState<string>("summary.executive");
  const [docs, setDocs] = useState<SelectableDoc[]>([]);
  const [selectedDocIds, setSelectedDocIds] = useState<string[]>([]);
  const [titleInput, setTitleInput] = useState("");
  const [sourceSearch, setSourceSearch] = useState("");
  const [customInstructions, setCustomInstructions] = useState("");
  const [draftMarkdown, setDraftMarkdown] = useState<string>("");
  const [generatedSources, setGeneratedSources] = useState<Source[]>([]);
  const [resultView, setResultView] = useState<"preview" | "edit">("preview");
  const [copied, setCopied] = useState(false);
  const [manuallyEdited, setManuallyEdited] = useState(false);
  const [artifacts, setArtifacts] = useState<StudioArtifactRecord[]>([]);
  const [jobs, setJobs] = useState<StudioJobRecord[]>([]);
  const [studioStatusMsg, setStudioStatusMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const filteredDocs = useMemo(() => {
    const query = sourceSearch.trim().toLowerCase();
    if (!query) return docs;
    return docs.filter((doc) => doc.filename.toLowerCase().includes(query));
  }, [docs, sourceSearch]);

  const loadWorkspaceData = useCallback(async () => {
    try {
      const searchRes = await searchDocuments(documentSearchClient, {
        status: "PROCESSED",
        lifecycleStatus: "ACTIVE",
        limit: 50,
      });
      setDocs(
        searchRes.items.map((item) => ({
          documentId: item.documentId,
          filename: item.filename,
          status: item.status,
          lifecycleStatus: item.lifecycleStatus || "ACTIVE",
          versionNumber: Number(item.versionNumber || 1),
        })),
      );
    } catch {
      setDocs([]);
    }

    try {
      const [artRes, jobRes] = await Promise.all([
        listStudioArtifacts(studioClient),
        listStudioJobs(studioClient),
      ]);
      setArtifacts(artRes.items || []);
      setJobs(jobRes.items || []);
      setStudioStatusMsg(null);
    } catch {
      setStudioStatusMsg(
        "El almacenamiento de entregables guardados no está disponible en este momento. " +
          "Aún puedes generar, revisar y descargar entregables en Markdown o CSV.",
      );
    }
  }, [documentSearchClient, studioClient]);

  useEffect(() => {
    void loadWorkspaceData();
  }, [loadWorkspaceData]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onRenamed = (event: Event) => {
      const detail = (event as CustomEvent<DocumentRenamedDetail>).detail;
      if (!detail?.documentId || !detail?.filename) return;
      setDocs((current) =>
        current.map((doc) =>
          doc.documentId === detail.documentId
            ? { ...doc, filename: detail.filename }
            : doc,
        ),
      );
    };
    window.addEventListener(DOCUMENT_RENAMED_EVENT, onRenamed);
    return () => window.removeEventListener(DOCUMENT_RENAMED_EVENT, onRenamed);
  }, []);

  function toggleDoc(documentId: string) {
    setSelectedDocIds((prev) =>
      prev.includes(documentId)
        ? prev.filter((id) => id !== documentId)
        : [...prev, documentId],
    );
  }

  async function handleOpenArtifact(art: StudioArtifactRecord) {
    setError(null);
    setNotice(null);
    try {
      const loaded = await getStudioArtifact(studioClient, art.artifact_id);
      const body =
        typeof loaded?.content?.body_md === "string"
          ? loaded.content.body_md
          : "";
      setTitleInput(loaded.title || art.title);
      if (loaded.template_id) setSelectedTemplate(loaded.template_id);
      setDraftMarkdown(body);
      setManuallyEdited(false);
      setResultView("preview");
      setActiveTab("generate");
      setNotice(
        `Entregable «${loaded.title || art.title}» cargado en el editor.`,
      );
    } catch (caught) {
      setError(
        toError(caught).message || "No se pudo abrir el entregable guardado.",
      );
    }
  }

  async function handleDeleteArtifact(art: StudioArtifactRecord) {
    if (
      typeof window !== "undefined" &&
      !window.confirm(`¿Eliminar el entregable «${art.title}»?`)
    ) {
      return;
    }
    setError(null);
    setNotice(null);
    try {
      await deleteStudioArtifact(studioClient, art.artifact_id);
      setNotice(`Entregable «${art.title}» eliminado.`);
      await loadWorkspaceData();
    } catch (caught) {
      setError(toError(caught).message || "No se pudo eliminar el entregable.");
    }
  }

  async function handleRetryJob(job: StudioJobRecord) {
    setError(null);
    setNotice(null);
    try {
      await retryStudioJob(studioClient, job.job_id);
      setNotice("Proceso reencolado correctamente.");
      await loadWorkspaceData();
    } catch (caught) {
      setError(toError(caught).message || "No se pudo reintentar el proceso.");
    }
  }

  async function handleGenerateDeliverable() {
    if (selectedDocIds.length === 0) {
      setError("Selecciona al menos un documento vigente antes de generar.");
      return;
    }
    const tpl =
      DELIVERABLE_TEMPLATES.find((t) => t.id === selectedTemplate) ||
      DELIVERABLE_TEMPLATES[0];
    const extra = customInstructions.trim();
    const prompt = extra
      ? `${tpl.prompt}\n\nInstrucciones adicionales del usuario: ${extra}`
      : tpl.prompt;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const response = await askExistingDocuments(chatClient, {
        question: prompt,
        sessionId: `studio-${selectedTemplate}-${Date.now()}`,
        documentIds: selectedDocIds,
      });
      if (response.providerStatus && response.providerStatus !== "ok") {
        setError(
          response.providerStatus === "insufficient_evidence"
            ? "No se encontró evidencia suficiente en los documentos seleccionados para generar este entregable."
            : "El motor de IA no pudo completar la generación en este momento. Inténtalo nuevamente en unos segundos.",
        );
        return;
      }
      setDraftMarkdown(response.answer);
      setGeneratedSources(response.sources || []);
      setResultView("preview");
      setManuallyEdited(false);
      if (!titleInput.trim()) {
        setTitleInput(
          `${tpl.label} (${selectedDocIds.length} ${selectedDocIds.length === 1 ? "documento" : "documentos"})`,
        );
      }
      setNotice(
        `Entregable generado con ${response.sources.length} ${response.sources.length === 1 ? "fuente verificada" : "fuentes verificadas"}.`,
      );
    } catch (caught) {
      setError(toError(caught).message);
    } finally {
      setBusy(false);
    }
  }

  async function handleSaveDeliverable() {
    if (!draftMarkdown.trim() || selectedDocIds.length === 0) {
      setError(
        "Genera un entregable con documentos seleccionados antes de guardar.",
      );
      return;
    }
    const tplLabel = TEMPLATE_LABELS[selectedTemplate] || selectedTemplate;
    const realCitations = generatedSources
      .filter((src) => Boolean(src.documentId || src.document_id))
      .slice(0, 12)
      .map((src, idx) => ({
        document_id: String(src.documentId || src.document_id),
        chunk_index:
          typeof src.chunkIndex === "number"
            ? src.chunkIndex
            : typeof src.chunk_index === "number"
              ? src.chunk_index
              : idx,
        quote_text: (
          src.content ||
          src.snippet ||
          src.filename ||
          "Cita verificada"
        )
          .trim()
          .slice(0, 580),
      }))
      .filter((cit) => cit.quote_text.length >= 3);

    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const saved = await createStudioArtifact(studioClient, {
        template_id: selectedTemplate,
        title: titleInput.trim() || tplLabel,
        document_ids: selectedDocIds,
        content: {
          template_id: selectedTemplate,
          template_version: "1.0.0",
          title: titleInput.trim() || tplLabel,
          body_md: draftMarkdown.slice(0, 32000),
          claims:
            realCitations.length > 0
              ? [
                  {
                    statement: (titleInput.trim() || tplLabel).slice(0, 1180),
                    citations: realCitations,
                  },
                ]
              : [],
        },
      });
      setArtifacts((prev) => [saved, ...prev]);
      setNotice(
        `Entregable guardado en Mis entregables guardados (versión ${saved.version}).`,
      );
    } catch (caught) {
      setError(toError(caught).message);
    } finally {
      setSaving(false);
    }
  }

  async function handleCopyMarkdown() {
    if (!draftMarkdown.trim()) return;
    try {
      await navigator.clipboard.writeText(draftMarkdown);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setError("No se pudo copiar al portapapeles.");
    }
  }

  const extractedTableCsv = useMemo(
    () => extractMarkdownTableCsv(draftMarkdown),
    [draftMarkdown],
  );

  return (
    <AppShell
      sidebarOpen={sidebarOpen}
      onSidebarChange={setSidebarOpen}
      pageTitle="Studio"
      onNavigate={onNavigate}
      sidebar={
        <Sidebar
          collapsed={!sidebarOpen}
          activeRoute={appRoutes.studio}
          onClose={() => setSidebarOpen(false)}
          onOpen={() => setSidebarOpen(true)}
          onLogout={logout}
          onNavigate={onNavigate}
          user={currentUser}
        />
      }
    >
      <main
        id="main-content"
        tabIndex={-1}
        className="settings-ai-page blandskron-screen"
      >
        <PageHeader
          eyebrow="KronDocs · Studio"
          title="Knowledge Studio"
          description="Elige documentos vigentes, genera entregables estructurados con citas verificables y guárdalos en Mis entregables guardados."
          icon={<Sparkles size={20} />}
          actions={
            <div className="ui-toolbar-row">
              <div
                className="studio-segmented-tabs"
                role="tablist"
                aria-label="Secciones de Studio"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "generate"}
                  className={`studio-segmented-tab ${activeTab === "generate" ? "active" : ""}`.trim()}
                  onClick={() => setActiveTab("generate")}
                >
                  Crear entregable
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={activeTab === "artifacts"}
                  className={`studio-segmented-tab ${activeTab === "artifacts" ? "active" : ""}`.trim()}
                  onClick={() => setActiveTab("artifacts")}
                >
                  Mis entregables guardados ({artifacts.length})
                </button>
              </div>
              <Button
                type="button"
                variant="secondary"
                onClick={() => void loadWorkspaceData()}
              >
                <RefreshCw size={14} aria-hidden="true" /> Actualizar
              </Button>
            </div>
          }
        />

        {studioStatusMsg && (
          <div className="settings-ai-alert" role="status">
            {studioStatusMsg}
          </div>
        )}
        {error && (
          <div
            className="settings-ai-alert settings-ai-alert-error"
            role="alert"
          >
            {error}
          </div>
        )}
        {notice && (
          <div className="settings-ai-alert settings-ai-alert-ok" role="status">
            {notice}
          </div>
        )}

        {activeTab === "generate" ? (
          <div className="settings-ai-grid studio-grid">
            <section
              className="settings-ai-card"
              aria-labelledby="studio-docs-heading"
            >
              <div className="settings-ai-card-title">
                <BookOpenCheck size={18} aria-hidden="true" />
                <h2 id="studio-docs-heading">
                  1. Selecciona documentos ({selectedDocIds.length}{" "}
                  {selectedDocIds.length === 1
                    ? "seleccionado"
                    : "seleccionados"}
                  )
                </h2>
              </div>
              <p className="settings-ai-meta">
                Mostrando documentos procesados en estado vigente.
              </p>
              {docs.length === 0 ? (
                <p className="settings-ai-meta">
                  No hay documentos vigentes disponibles todavía. Sube y procesa
                  archivos en Documentos para crear tu primer entregable.
                </p>
              ) : (
                <>
                  <input
                    type="search"
                    value={sourceSearch}
                    onChange={(event) => setSourceSearch(event.target.value)}
                    placeholder="Buscar documento por nombre…"
                    aria-label="Buscar documento fuente"
                    style={{
                      width: "100%",
                      padding: "7px 10px",
                      marginBottom: 8,
                      borderRadius: "var(--radius-md)",
                      border: "1px solid var(--border)",
                      background: "var(--surface-subtle)",
                      color: "var(--foreground)",
                    }}
                  />
                  <div className="ui-scroll-box">
                    {filteredDocs.map((doc) => (
                      <label
                        key={doc.documentId}
                        className="ui-check-row studio-doc-row"
                      >
                        <input
                          type="checkbox"
                          checked={selectedDocIds.includes(doc.documentId)}
                          onChange={() => toggleDoc(doc.documentId)}
                        />
                        <span className="studio-doc-name" title={doc.filename}>
                          {doc.filename}
                        </span>
                        <span
                          className={`studio-doc-badge ${lifecycleBadgeClass(doc.lifecycleStatus)}`}
                        >
                          {formatVersionBadge(
                            doc.versionNumber,
                            doc.lifecycleStatus,
                          )}
                        </span>
                      </label>
                    ))}
                  </div>
                </>
              )}

              <div className="settings-ai-card-title">
                <Sparkles size={18} aria-hidden="true" />
                <h2>2. Tipo de entregable</h2>
              </div>
              <div className="ui-stack-md">
                {DELIVERABLE_TEMPLATES.map((tpl) => {
                  const isSelected = selectedTemplate === tpl.id;
                  return (
                    <button
                      key={tpl.id}
                      type="button"
                      aria-pressed={isSelected}
                      className={`studio-template-option ${isSelected ? "is-selected" : ""}`.trim()}
                      onClick={() => setSelectedTemplate(tpl.id)}
                    >
                      <strong>{tpl.label}</strong>
                      <small>{tpl.description}</small>
                    </button>
                  );
                })}
              </div>
            </section>

            <section
              className="settings-ai-card"
              aria-labelledby="studio-editor-heading"
            >
              <div className="settings-ai-card-title">
                <FileText size={18} aria-hidden="true" />
                <h2 id="studio-editor-heading">3. Resultado y exportación</h2>
              </div>
              <label className="ui-field-label">
                Título del entregable
                <input
                  type="text"
                  value={titleInput}
                  placeholder="Ej. Resumen ejecutivo trimestral"
                  onChange={(e) => setTitleInput(e.target.value)}
                />
              </label>

              <label className="ui-field-label">
                Instrucciones adicionales (opcional)
                <input
                  type="text"
                  value={customInstructions}
                  maxLength={500}
                  placeholder="Ej. Enfócate en fechas límite, responsables y excepciones…"
                  onChange={(e) => setCustomInstructions(e.target.value)}
                />
              </label>

              <div className="settings-ai-actions studio-primary-actions">
                <Button
                  type="button"
                  variant="primary"
                  disabled={busy || saving || selectedDocIds.length === 0}
                  onClick={() => void handleGenerateDeliverable()}
                >
                  <Sparkles size={15} aria-hidden="true" />
                  {busy ? "Generando entregable…" : "Generar entregable"}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={busy || saving || !draftMarkdown.trim()}
                  onClick={() => void handleSaveDeliverable()}
                >
                  <Save size={14} aria-hidden="true" />
                  {saving ? "Guardando…" : "Guardar entregable"}
                </Button>
              </div>

              {manuallyEdited && (
                <div className="settings-ai-alert" role="status">
                  Editaste este texto manualmente. Si necesitas recalcular las
                  referencias exactas, vuelve a generar el entregable.
                </div>
              )}

              <div className="studio-result-toolbar">
                <div
                  className="studio-view-toggle"
                  role="group"
                  aria-label="Modo de visualización del entregable"
                >
                  <button
                    type="button"
                    className={`studio-view-btn ${resultView === "preview" ? "active" : ""}`.trim()}
                    aria-pressed={resultView === "preview"}
                    onClick={() => setResultView("preview")}
                  >
                    <Eye size={14} aria-hidden="true" />
                    <span>Vista previa</span>
                  </button>
                  <button
                    type="button"
                    className={`studio-view-btn ${resultView === "edit" ? "active" : ""}`.trim()}
                    aria-pressed={resultView === "edit"}
                    onClick={() => setResultView("edit")}
                  >
                    <Pencil size={14} aria-hidden="true" />
                    <span>Editar texto</span>
                  </button>
                </div>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!draftMarkdown.trim()}
                  onClick={() => void handleCopyMarkdown()}
                >
                  {copied ? (
                    <>
                      <Check size={14} aria-hidden="true" /> Copiado
                    </>
                  ) : (
                    <>
                      <Copy size={14} aria-hidden="true" /> Copiar
                    </>
                  )}
                </Button>
              </div>

              {resultView === "edit" ? (
                <textarea
                  aria-label="Editor de texto del entregable"
                  rows={10}
                  className="ui-code-textarea"
                  placeholder="El entregable generado a partir de tus documentos aparecerá aquí."
                  value={draftMarkdown}
                  onChange={(event) => {
                    setDraftMarkdown(event.target.value);
                    setManuallyEdited(true);
                  }}
                />
              ) : draftMarkdown.trim() ? (
                <div className="ui-subcard studio-preview-card">
                  <SafeMarkdown content={draftMarkdown} />
                </div>
              ) : (
                <div className="studio-preview-empty">
                  <p>
                    Selecciona uno o varios documentos vigentes, elige un tipo
                    de entregable y pulsa <strong>Generar entregable</strong>{" "}
                    para ver aquí el resultado formateado.
                  </p>
                </div>
              )}

              <div className="settings-ai-actions">
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!draftMarkdown.trim()}
                  onClick={() =>
                    triggerSafeFileDownload(
                      draftMarkdown,
                      `${selectedTemplate}.md`,
                      "text/markdown;charset=utf-8",
                    )
                  }
                >
                  <Download size={14} aria-hidden="true" /> Descargar Markdown
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={!extractedTableCsv}
                  title={
                    extractedTableCsv
                      ? "Descargar tabla extraída en formato CSV"
                      : "Genera un entregable con tabla comparativa para exportar en CSV"
                  }
                  onClick={() => {
                    if (!extractedTableCsv) return;
                    triggerSafeFileDownload(
                      extractedTableCsv,
                      `${selectedTemplate}-tabla.csv`,
                      "text/csv;charset=utf-8",
                    );
                  }}
                >
                  <Download size={14} aria-hidden="true" /> Descargar tabla CSV
                </Button>
              </div>
            </section>
          </div>
        ) : (
          <div className="settings-ai-grid">
            <section className="settings-ai-card">
              <h2>Mis entregables guardados ({artifacts.length})</h2>
              {artifacts.length === 0 ? (
                <p className="settings-ai-meta">
                  Aún no has guardado entregables. Crea uno en la pestaña{" "}
                  <strong>Crear entregable</strong> y pulsa{" "}
                  <strong>Guardar entregable</strong>.
                </p>
              ) : (
                <ul className="ui-list">
                  {artifacts.map((art) => (
                    <li
                      key={art.artifact_id}
                      className={
                        highlightedArtifactId === art.artifact_id
                          ? "ui-selectable-item ui-selectable-item--active ui-toolbar-row"
                          : "ui-toolbar-row"
                      }
                      style={{
                        justifyContent: "space-between",
                        flexWrap: "wrap",
                        gap: 8,
                      }}
                    >
                      <span>
                        <strong>{art.title}</strong> —{" "}
                        <span>
                          {TEMPLATE_LABELS[art.template_id] || art.template_id}
                        </span>{" "}
                        (v{art.version})
                      </span>
                      <div className="ui-toolbar-row" style={{ gap: 6 }}>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => void handleOpenArtifact(art)}
                        >
                          <Eye size={14} aria-hidden="true" /> Abrir
                        </Button>
                        <Button
                          type="button"
                          variant="secondary"
                          onClick={() => void handleDeleteArtifact(art)}
                          aria-label={`Eliminar entregable ${art.title}`}
                        >
                          <Trash2 size={14} aria-hidden="true" />
                        </Button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {jobs.length > 0 && (
                <>
                  <h3>Procesos recientes</h3>
                  <ul className="ui-list">
                    {jobs.map((job) => (
                      <li key={job.job_id} className="ui-toolbar-row">
                        <span>
                          {TEMPLATE_LABELS[job.template_id] || job.template_id}{" "}
                          — {JOB_STATUS_LABELS[job.status] || job.status}
                        </span>
                        {(job.status === "PENDING" ||
                          job.status === "RUNNING") && (
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() =>
                              void cancelStudioJob(
                                studioClient,
                                job.job_id,
                              ).then(() => loadWorkspaceData())
                            }
                          >
                            Cancelar
                          </Button>
                        )}
                        {(job.status === "FAILED" ||
                          job.status === "CANCELLED") && (
                          <Button
                            type="button"
                            variant="secondary"
                            onClick={() => void handleRetryJob(job)}
                          >
                            <RefreshCw size={14} aria-hidden="true" />{" "}
                            Reintentar
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </section>
          </div>
        )}
      </main>
    </AppShell>
  );
}
