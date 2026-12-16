import type { MaybeClient } from "@/shared/api/types.ts";
import { requireClient } from "@/shared/api/types.ts";
import { Button } from "@/shared/components/Button/Button.tsx";
import { FileArchive, FileText, Upload, X } from "@/shared/components/Icon";
import { useRef, useState } from "react";

export interface MarkdownBatchItem {
  path_rel: string;
  status: "created" | "reused" | "rejected" | string;
  document_id?: string | null;
  reason?: string | null;
}

export interface MarkdownBatchSummary {
  batch_id: string;
  created: number;
  reused: number;
  rejected: number;
  items: MarkdownBatchItem[];
}

export function importMarkdownBatchFiles(
  documentClient: MaybeClient,
  files: File[],
) {
  const formData = new FormData();
  for (const file of files) {
    formData.append("files", file);
  }
  formData.append("process", "true");
  return requireClient(documentClient)<MarkdownBatchSummary>(
    "/api/v1/documents/import-batch",
    {
      method: "POST",
      body: formData,
    },
  );
}

export function MarkdownBatchImportCard({
  documentClient,
  onImported,
  embedded = false,
}: {
  documentClient: MaybeClient;
  onImported?: () => void;
  embedded?: boolean;
}) {
  const [files, setFiles] = useState<File[]>([]);
  const [dragActive, setDragActive] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summary, setSummary] = useState<MarkdownBatchSummary | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  function addSelectedFiles(incoming: FileList | File[] | null) {
    if (!incoming) return;
    const list = Array.from(incoming);
    if (!list.length) return;
    setFiles((prev) => {
      const seen = new Set(prev.map((f) => `${f.name}:${f.size}`));
      const next = [...prev];
      for (const file of list) {
        const key = `${file.name}:${file.size}`;
        if (!seen.has(key)) {
          seen.add(key);
          next.push(file);
        }
      }
      return next;
    });
    setError(null);
    setSummary(null);
  }

  function removeFile(index: number) {
    setFiles((prev) => prev.filter((_, idx) => idx !== index));
  }

  async function handleImport(event: React.FormEvent) {
    event.preventDefault();
    if (!files.length || busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await importMarkdownBatchFiles(documentClient, files);
      setSummary(result);
      setFiles([]);
      if (fileInputRef.current) fileInputRef.current.value = "";
      onImported?.();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "No se pudo completar la importación de la colección.",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <section
      className={
        embedded
          ? "ui-batch-panel"
          : "application-row ui-batch-card ui-batch-panel"
      }
      aria-labelledby="markdown-batch-heading"
    >
      <div className="ui-batch-card-header">
        <span className="ui-batch-card-icon" aria-hidden="true">
          <FileArchive size={20} />
        </span>
        <div className="ui-batch-card-copy">
          <h3 id="markdown-batch-heading">
            Importar colección (Markdown / ZIP)
          </h3>
          <p>
            Sube uno o varios archivos Markdown (<code>.md</code>,{" "}
            <code>.txt</code>) o un paquete <code>.zip</code> con detección
            automática de duplicados y validación de seguridad.
          </p>
        </div>
      </div>

      <form onSubmit={handleImport} className="ui-batch-form">
        <div
          className={`ui-dropzone ${dragActive ? "is-dragging" : ""} ${busy ? "is-disabled" : ""}`.trim()}
          onDragOver={(event) => {
            event.preventDefault();
            if (!busy) setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(event) => {
            event.preventDefault();
            setDragActive(false);
            if (!busy) addSelectedFiles(event.dataTransfer.files);
          }}
        >
          <input
            ref={fileInputRef}
            id="markdown-batch-file-input"
            type="file"
            accept=".zip,.md,.markdown,.txt"
            multiple
            className="sr-only"
            aria-label="Seleccionar archivo ZIP o notas Markdown"
            onChange={(event) => addSelectedFiles(event.target.files)}
            disabled={busy}
          />
          <Upload size={22} className="ui-dropzone-icon" aria-hidden="true" />
          <p className="ui-dropzone-title">
            Arrastra aquí tus archivos o paquete ZIP
          </p>
          <p className="ui-dropzone-hint">
            Formatos admitidos: .zip, .md, .markdown, .txt
          </p>
          <Button
            type="button"
            variant="secondary"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
          >
            Elegir archivos
          </Button>
        </div>

        {files.length > 0 && (
          <ul
            className="ui-batch-file-list"
            aria-label="Archivos seleccionados"
          >
            {files.map((file, index) => (
              <li
                key={`${file.name}-${file.size}-${index}`}
                className="ui-batch-file-item"
              >
                <FileText size={14} aria-hidden="true" />
                <span className="ui-batch-file-name" title={file.name}>
                  {file.name}
                </span>
                <button
                  type="button"
                  className="ui-batch-file-remove"
                  onClick={() => removeFile(index)}
                  disabled={busy}
                  aria-label={`Quitar ${file.name}`}
                >
                  <X size={13} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        )}

        <div className="ui-batch-actions">
          <Button
            type="submit"
            variant="primary"
            disabled={busy || files.length === 0}
          >
            <Upload size={15} aria-hidden="true" />
            {busy
              ? "Importando colección…"
              : files.length > 0
                ? `Importar ${files.length} ${files.length === 1 ? "archivo" : "archivos"}`
                : "Importar colección"}
          </Button>
        </div>
      </form>

      {error && (
        <p role="alert" className="settings-ai-alert settings-ai-alert-error">
          {error}
        </p>
      )}

      {summary && (
        <div role="status" className="settings-ai-alert settings-ai-alert-ok">
          Importación completada: <strong>{summary.created}</strong> nuevos ·{" "}
          <strong>{summary.reused}</strong> existentes reutilizados ·{" "}
          <strong>{summary.rejected}</strong> omitidos.
        </div>
      )}
    </section>
  );
}
