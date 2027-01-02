import { useAuthContext } from "@/app/providers/AuthProvider.tsx";
import { appRoutes } from "@/app/router/routes.ts";
import type { PageProps } from "@/app/router/useAppRouter.ts";
import {
  fetchAuditLogs,
  type AuditLogEntry,
} from "@/features/audit-logs/api/audit-logs.api.ts";
import {
  AUDIT_FILTER_OPTIONS,
  formatAuditActionLabel,
  formatAuditMetadataEntries,
  formatAuditResourceLabel,
  formatLocalAuditDate,
  summarizeAuditMetadata,
} from "@/features/audit-logs/lib/auditLabels.ts";
import { listUsers } from "@/features/auth/api/user-management.api.ts";
import { Button } from "@/shared/components/Button/Button.tsx";
import {
  Download,
  Eye,
  RefreshCw,
  ShieldAlert,
  X,
} from "@/shared/components/Icon";
import { ModalDialog } from "@/shared/components/ModalDialog.tsx";
import { PageState } from "@/shared/components/PageState.tsx";
import { toError } from "@/shared/lib/errors.ts";
import { SettingsCenterLayout } from "@/widgets/SettingsCenterLayout/SettingsCenterLayout.tsx";
import { useCallback, useDeferredValue, useEffect, useState } from "react";

const PAGE_SIZE = 50;

function readAuditUserFilterFromLocation(): { userId: string; label: string } {
  if (typeof window === "undefined") return { userId: "", label: "" };
  const params = new URLSearchParams(window.location.search);
  const userId = (params.get("user") || params.get("actor") || "").trim();
  const label = (params.get("label") || "").trim();
  return { userId, label };
}

function csvSafeCell(value: unknown): string {
  const raw = String(value ?? "");
  const neutralized = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  return `"${neutralized.replace(/"/g, '""')}"`;
}

export function buildAuditLogsCsv(rows: AuditLogEntry[]): string {
  const header = [
    "audit_id",
    "created_at",
    "action",
    "resource_type",
    "actor_user_id",
    "metadata",
  ]
    .map(csvSafeCell)
    .join(",");
  const body = rows.map((row) =>
    [
      row.audit_id,
      row.created_at,
      row.action,
      row.resource_type,
      row.actor_user_id || "",
      JSON.stringify(row.metadata ?? {}),
    ]
      .map(csvSafeCell)
      .join(","),
  );
  return [header, ...body].join("\n");
}

const RESOURCE_FILTER_OPTIONS = [
  { value: "", label: "Todos los recursos" },
  { value: "document", label: "Documento" },
  { value: "document_assignment", label: "Asignación" },
  { value: "tenant", label: "Organización" },
  { value: "tenant_area", label: "Área" },
  { value: "tenant_group", label: "Grupo" },
  { value: "tenant_membership", label: "Usuario / Membresía" },
  { value: "ai_runtime", label: "Configuración de IA" },
  { value: "auth", label: "Autenticación" },
];

export function AuditLogsPage({ onNavigate }: PageProps) {
  const { authClient } = useAuthContext();
  const initialUserFilter = readAuditUserFilterFromLocation();
  const [items, setItems] = useState<AuditLogEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [actionFilter, setActionFilter] = useState("");
  const [resourceFilter, setResourceFilter] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [customSearch, setCustomSearch] = useState("");
  const [userFilter, setUserFilter] = useState(initialUserFilter.userId);
  const [userFilterLabel, setUserFilterLabel] = useState(
    initialUserFilter.label,
  );
  const [actorsById, setActorsById] = useState<Record<string, string>>({});
  const deferredSearch = useDeferredValue(customSearch.trim());
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [exportingCsv, setExportingCsv] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedRow, setSelectedRow] = useState<AuditLogEntry | null>(null);

  useEffect(() => {
    let active = true;
    listUsers(authClient)
      .then((loaded) => {
        if (!active) return;
        const nextMap: Record<string, string> = {};
        for (const u of loaded) {
          const fullName = `${u.firstName} ${u.lastName}`.trim();
          nextMap[String(u.id)] = fullName || `@${u.username}`;
        }
        setActorsById(nextMap);
        if (userFilter && !userFilterLabel && nextMap[userFilter]) {
          setUserFilterLabel(nextMap[userFilter]);
        }
      })
      .catch(() => {
        // Conserva respaldo legible si no se puede resolver el listado de usuarios.
      });
    return () => {
      active = false;
    };
  }, [authClient, userFilter, userFilterLabel]);

  const resolveActorLabel = useCallback(
    (actorId: string | null) => {
      if (!actorId) return "Sistema";
      return actorsById[String(actorId)] || `Usuario #${actorId}`;
    },
    [actorsById],
  );

  const loadLogs = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const page = await fetchAuditLogs(authClient, {
          action: actionFilter || undefined,
          resourceType: resourceFilter || undefined,
          dateFrom: dateFrom || undefined,
          dateTo: dateTo || undefined,
          search: deferredSearch || undefined,
          userId: userFilter || undefined,
          limit: PAGE_SIZE,
          offset,
          signal,
        });
        if (signal?.aborted) return;
        setItems(page.items);
        setTotal(page.total);
      } catch (caught) {
        if (
          signal?.aborted ||
          (caught instanceof Error && caught.name === "AbortError")
        ) {
          return;
        }
        setError(
          toError(caught).message ||
            "No se pudo cargar el historial de auditoría.",
        );
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [
      authClient,
      actionFilter,
      resourceFilter,
      dateFrom,
      dateTo,
      deferredSearch,
      userFilter,
      offset,
    ],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadLogs(controller.signal);
    return () => controller.abort();
  }, [loadLogs]);

  const handleClearUserFilter = () => {
    setUserFilter("");
    setUserFilterLabel("");
    setOffset(0);
    onNavigate(appRoutes.auditLogs, true);
  };

  const handleExportCsv = async () => {
    setExportingCsv(true);
    try {
      const fullPage =
        total > items.length
          ? await fetchAuditLogs(authClient, {
              action: actionFilter || undefined,
              resourceType: resourceFilter || undefined,
              dateFrom: dateFrom || undefined,
              dateTo: dateTo || undefined,
              search: deferredSearch || undefined,
              userId: userFilter || undefined,
              limit: Math.min(total, 1000),
              offset: 0,
            })
          : { items };
      const csv = buildAuditLogsCsv(fullPage.items);
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `krondocs-auditoria-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } catch {
      const csv = buildAuditLogsCsv(items);
      const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `krondocs-auditoria-${new Date().toISOString().slice(0, 10)}.csv`;
      link.click();
      URL.revokeObjectURL(url);
    } finally {
      setExportingCsv(false);
    }
  };

  const handleExportPdf = () => {
    if (typeof window !== "undefined") {
      window.print();
    }
  };

  const selectedDate = selectedRow
    ? formatLocalAuditDate(selectedRow.created_at)
    : null;
  const selectedMetadataEntries = formatAuditMetadataEntries(
    selectedRow?.metadata,
  );

  return (
    <SettingsCenterLayout
      activeSection="audit"
      title="Auditoría de seguridad"
      subtitle="Registro persistente de cambios administrativos, operaciones documentales y eventos críticos sin exposición de secretos."
      onNavigate={onNavigate}
    >
      <section className="settings-card">
        <div className="settings-card-header">
          <div className="ui-toolbar-row" style={{ flexWrap: "wrap" }}>
            <label
              htmlFor="audit-action-select"
              style={{ fontSize: "0.84rem", fontWeight: 600 }}
            >
              Tipo de acción:
            </label>
            <select
              id="audit-action-select"
              value={actionFilter}
              onChange={(event) => {
                setActionFilter(event.target.value);
                setOffset(0);
              }}
              style={{
                padding: "7px 10px",
                borderRadius: "var(--radius-md)",
                border: "1px solid var(--border)",
                background: "var(--surface-subtle)",
                color: "var(--foreground)",
              }}
            >
              {AUDIT_FILTER_OPTIONS.map((option) => (
                <option key={option.value || "all"} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>

            <select
              id="audit-resource-select"
              aria-label="Filtrar por tipo de recurso"
              value={resourceFilter}
              onChange={(event) => {
                setResourceFilter(event.target.value);
                setOffset(0);
              }}
              style={{
                padding: "7px 10px",
                borderRadius: "var(--radius-md)",
                border: "1px solid var(--border)",
                background: "var(--surface-subtle)",
                color: "var(--foreground)",
              }}
            >
              {RESOURCE_FILTER_OPTIONS.map((option) => (
                <option key={option.value || "all"} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>

            <input
              id="audit-date-from"
              type="date"
              aria-label="Desde"
              title="Desde"
              value={dateFrom}
              onChange={(event) => {
                setDateFrom(event.target.value);
                setOffset(0);
              }}
              style={{
                padding: "6px 8px",
                borderRadius: "var(--radius-md)",
                border: "1px solid var(--border)",
                background: "var(--surface-subtle)",
                color: "var(--foreground)",
              }}
            />

            <input
              id="audit-date-to"
              type="date"
              aria-label="Hasta"
              title="Hasta"
              value={dateTo}
              onChange={(event) => {
                setDateTo(event.target.value);
                setOffset(0);
              }}
              style={{
                padding: "6px 8px",
                borderRadius: "var(--radius-md)",
                border: "1px solid var(--border)",
                background: "var(--surface-subtle)",
                color: "var(--foreground)",
              }}
            />

            <input
              id="audit-action-filter"
              type="search"
              aria-label="Buscar por texto de acción"
              placeholder="Buscar acción…"
              value={customSearch}
              onChange={(event) => {
                setCustomSearch(event.target.value);
                setOffset(0);
              }}
              style={{
                padding: "7px 10px",
                borderRadius: "var(--radius-md)",
                border: "1px solid var(--border)",
                background: "var(--surface-subtle)",
                color: "var(--foreground)",
                minWidth: "160px",
              }}
            />

            {userFilter && (
              <span
                className="admin-perm-chip"
                role="status"
                style={{
                  display: "inline-flex",
                  alignItems: "center",
                  gap: "6px",
                  padding: "4px 10px",
                }}
              >
                Usuario: {userFilterLabel || "Cuenta seleccionada"}
                <button
                  type="button"
                  aria-label="Quitar filtro de usuario"
                  onClick={handleClearUserFilter}
                  style={{
                    border: 0,
                    background: "transparent",
                    color: "inherit",
                    cursor: "pointer",
                    display: "inline-flex",
                    alignItems: "center",
                    padding: 0,
                  }}
                >
                  <X size={14} aria-hidden="true" />
                </button>
              </span>
            )}
          </div>

          <div className="ui-toolbar-row">
            <Button
              type="button"
              variant="secondary"
              onClick={() => void handleExportCsv()}
              disabled={loading || exportingCsv || items.length === 0}
            >
              <Download size={15} aria-hidden="true" />
              {exportingCsv ? "Exportando…" : "Exportar CSV"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={handleExportPdf}
              disabled={loading || items.length === 0}
            >
              Exportar PDF
            </Button>
            <Button
              type="button"
              variant="secondary"
              onClick={() => void loadLogs()}
              disabled={loading}
            >
              <RefreshCw size={15} aria-hidden="true" />
              Actualizar ({total})
            </Button>
          </div>
        </div>

        {loading && <PageState title="Cargando auditoría…" loading />}
        {!loading && error && (
          <div
            className="settings-ai-alert settings-ai-alert-error"
            role="alert"
          >
            {error}
          </div>
        )}

        {!loading && !error && (
          <>
            {items.length === 0 ? (
              <p className="settings-ai-meta">
                <ShieldAlert size={15} aria-hidden="true" /> Sin eventos
                registrados para el filtro actual.
              </p>
            ) : (
              <div className="ui-table-scroll">
                <table className="ui-data-table">
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Actor</th>
                      <th>Acción</th>
                      <th>Recurso</th>
                      <th>Resumen</th>
                      <th>Detalle</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((row) => {
                      const formattedDate = formatLocalAuditDate(
                        row.created_at,
                      );
                      return (
                        <tr key={row.audit_id}>
                          <td title={formattedDate.utc}>
                            {formattedDate.local}
                          </td>
                          <td>{resolveActorLabel(row.actor_user_id)}</td>
                          <td>
                            <strong>
                              {formatAuditActionLabel(row.action)}
                            </strong>
                          </td>
                          <td>{formatAuditResourceLabel(row.resource_type)}</td>
                          <td>{summarizeAuditMetadata(row.metadata)}</td>
                          <td>
                            <button
                              type="button"
                              className="settings-copy-btn"
                              onClick={() => setSelectedRow(row)}
                              aria-label={`Ver detalle del evento ${formatAuditActionLabel(row.action)}`}
                            >
                              <Eye size={13} aria-hidden="true" />
                              <span>Ver</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
            {total > PAGE_SIZE && (
              <div
                className="ui-toolbar-row"
                aria-label="Paginación de auditoría"
              >
                <Button
                  type="button"
                  variant="secondary"
                  disabled={offset === 0 || loading}
                  onClick={() =>
                    setOffset((prev) => Math.max(0, prev - PAGE_SIZE))
                  }
                >
                  Anterior
                </Button>
                <span className="settings-ai-meta">
                  Mostrando {offset + 1}–
                  {Math.min(offset + items.length, total)} de {total}
                </span>
                <Button
                  type="button"
                  variant="secondary"
                  disabled={offset + PAGE_SIZE >= total || loading}
                  onClick={() => setOffset((prev) => prev + PAGE_SIZE)}
                >
                  Siguiente
                </Button>
              </div>
            )}
          </>
        )}
      </section>

      {selectedRow && selectedDate && (
        <div
          className="document-preview-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setSelectedRow(null);
          }}
        >
          <ModalDialog
            className="modal-card"
            aria-label="Detalle de evento de auditoría"
            onClose={() => setSelectedRow(null)}
          >
            <div className="settings-card-header" style={{ marginBottom: 14 }}>
              <div>
                <h2 style={{ margin: 0 }}>
                  {formatAuditActionLabel(selectedRow.action)}
                </h2>
                <p style={{ margin: "4px 0 0", fontSize: "0.82rem" }}>
                  Código técnico: <code>{selectedRow.action}</code>
                </p>
              </div>
              <button
                type="button"
                className="settings-copy-btn"
                onClick={() => setSelectedRow(null)}
                aria-label="Cerrar detalle de auditoría"
              >
                <X size={15} aria-hidden="true" />
              </button>
            </div>

            <div className="settings-kv-list" style={{ marginBottom: 14 }}>
              <div className="settings-kv-item">
                <span>Fecha local</span>
                <strong>{selectedDate.local}</strong>
              </div>
              <div className="settings-kv-item">
                <span>Fecha UTC</span>
                <strong>{selectedDate.utc}</strong>
              </div>
              <div className="settings-kv-item">
                <span>Recurso</span>
                <strong>
                  {formatAuditResourceLabel(selectedRow.resource_type)}
                </strong>
              </div>
              <div className="settings-kv-item">
                <span>Actor</span>
                <strong>{resolveActorLabel(selectedRow.actor_user_id)}</strong>
              </div>
              <div className="settings-kv-item">
                <span>ID de evento</span>
                <strong>{selectedRow.audit_id}</strong>
              </div>
            </div>

            <div className="settings-card" style={{ gap: 8 }}>
              <strong style={{ fontSize: "0.85rem" }}>
                Campos registrados
              </strong>
              {selectedMetadataEntries.length === 0 ? (
                <p
                  style={{
                    margin: 0,
                    fontSize: "0.84rem",
                    color: "var(--foreground-muted)",
                  }}
                >
                  Este evento no incluyó atributos adicionales.
                </p>
              ) : (
                <div className="settings-kv-list">
                  {selectedMetadataEntries.map((entry) => (
                    <div key={entry.key} className="settings-kv-item">
                      <span>{entry.label}</span>
                      <strong
                        style={
                          entry.key === "document_sha256"
                            ? {
                                fontFamily: "var(--font-mono)",
                                wordBreak: "break-all",
                                fontSize: "0.78rem",
                              }
                            : undefined
                        }
                      >
                        {entry.value}
                      </strong>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </ModalDialog>
        </div>
      )}
    </SettingsCenterLayout>
  );
}
