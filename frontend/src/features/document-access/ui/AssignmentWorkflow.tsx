import type { DocumentItem } from "@/entities/document/model/types.ts";
import type { listUsers } from "@/features/auth/api/user-management.api.ts";
import { ModalDialog } from "@/shared/components/ModalDialog.tsx";
import { formatDate } from "@/shared/utils/format.ts";
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  History,
  X,
} from "@/shared/components/Icon";
import { useState, type FormEvent } from "react";
import type {
  Assignment,
  AssignmentEvent,
} from "../api/document-access.api.ts";

export const MIN_REJECTION_REASON_LENGTH = 5;
export const MAX_REJECTION_REASON_LENGTH = 500;

export function validateRejectionReason(raw: string): {
  valid: boolean;
  trimmed: string;
  error: string;
} {
  const trimmed = (raw || "").trim();
  if (!trimmed) {
    return {
      valid: false,
      trimmed,
      error: "Debes indicar el motivo del rechazo antes de confirmar.",
    };
  }
  if (trimmed.length < MIN_REJECTION_REASON_LENGTH) {
    return {
      valid: false,
      trimmed,
      error: `El motivo debe tener al menos ${MIN_REJECTION_REASON_LENGTH} caracteres.`,
    };
  }
  if (trimmed.length > MAX_REJECTION_REASON_LENGTH) {
    return {
      valid: false,
      trimmed,
      error: `El motivo no puede superar los ${MAX_REJECTION_REASON_LENGTH} caracteres.`,
    };
  }
  return { valid: true, trimmed, error: "" };
}

export function canRegisterConformity(
  assignment: Pick<Assignment, "status" | "signedAt">,
): boolean {
  if (assignment.signedAt) return false;
  return (
    assignment.status === "PENDING" ||
    assignment.status === "VIEWED" ||
    assignment.status === "ACCEPTED" ||
    assignment.status === "APPROVED"
  );
}

export function findExistingConformityAssignment(
  assignments: Assignment[] | undefined,
  documentId?: string | null,
  userId?: string | null,
): Assignment | null {
  if (!assignments?.length || !documentId || !userId) return null;
  return (
    assignments.find(
      (item) =>
        item.documentId === documentId &&
        item.assignedToUserId === userId &&
        (item.status === "SIGNED" || Boolean(item.signedAt)),
    ) || null
  );
}

interface AssignmentForm {
  userId: string;
  allowDownload: boolean;
  dueAt: string;
}

interface WorkflowPage {
  loading: boolean;
  error: string;
  hasMore: boolean;
  reload: () => void;
  loadMore: () => void;
}

function isAssignmentOverdue(assignment: Assignment): boolean {
  if (!assignment.dueAt) return false;
  if (assignment.status !== "PENDING" && assignment.status !== "VIEWED") {
    return false;
  }
  const dueMs = new Date(assignment.dueAt).getTime();
  return Number.isFinite(dueMs) && dueMs < Date.now();
}

export function AssignmentWorkflowList({
  assignments,
  mode,
  onAction,
  onDownload,
  onPreview,
  onViewHistory,
  usersById,
  pagination,
}: {
  assignments: Assignment[];
  mode: "assigned" | "managed";
  onAction: (assignment: Assignment, action: string) => void;
  onDownload: (assignment: Assignment) => void;
  onPreview?: (assignment: Assignment) => void;
  onViewHistory?: (assignment: Assignment) => void;
  usersById?: Map<string, string>;
  pagination: WorkflowPage;
}) {
  const [statusFilter, setStatusFilter] = useState("ALL");
  const isAssigned = mode === "assigned";
  const STATUS_LABELS: Record<string, string> = {
    PENDING: "Pendiente",
    SIGNED: "Conformidad registrada",
    APPROVED: "Aprobado",
    ACCEPTED: "Aprobado",
    REJECTED: "Rechazado",
    VIEWED: "Visto",
    CANCELLED: "Cancelado",
    EXPIRED: "Vencido",
  };

  const filteredAssignments = assignments.filter((assignment) => {
    if (statusFilter === "ALL") return true;
    if (statusFilter === "OVERDUE") return isAssignmentOverdue(assignment);
    if (statusFilter === "APPROVED") {
      return (
        assignment.status === "APPROVED" || assignment.status === "ACCEPTED"
      );
    }
    return assignment.status === statusFilter;
  });

  const resolvePersonLabel = (id: string, fallback: string) => {
    const mapped = usersById?.get(String(id));
    return mapped || fallback;
  };

  return (
    <section className="documents-list-section">
      <div className="section-header-row" style={{ flexWrap: "wrap", gap: 10 }}>
        <h3>
          {isAssigned ? "Documentos asignados a mí" : "Documentos que gestiono"}
        </h3>
        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 10,
            flexWrap: "wrap",
          }}
        >
          <select
            aria-label="Filtrar asignaciones por estado"
            className="documents-lifecycle-select"
            value={statusFilter}
            onChange={(event) => setStatusFilter(event.target.value)}
          >
            <option value="ALL">Todos los estados</option>
            <option value="PENDING">Pendientes</option>
            <option value="VIEWED">Vistos</option>
            <option value="OVERDUE">Vencidas</option>
            <option value="APPROVED">Aprobados</option>
            <option value="SIGNED">Con conformidad</option>
            <option value="REJECTED">Rechazados</option>
            <option value="CANCELLED">Cancelados</option>
          </select>
          <span className="section-header-badge">
            {filteredAssignments.length}{" "}
            {filteredAssignments.length === 1 ? "asignación" : "asignaciones"}
          </span>
        </div>
      </div>
      <div className="workflow-list">
        {filteredAssignments.map((assignment) => {
          const canReviewDecision =
            assignment.status === "PENDING" || assignment.status === "VIEWED";
          const canCancel =
            assignment.status === "PENDING" || assignment.status === "VIEWED";
          const canConform = canRegisterConformity(assignment);
          const hasConformity =
            assignment.status === "SIGNED" || Boolean(assignment.signedAt);
          const overdue = isAssignmentOverdue(assignment);
          const displayFilename =
            assignment.filename?.trim() || "Documento asignado";
          const personCopy = isAssigned
            ? `Asignado por ${resolvePersonLabel(assignment.assignedByUserId, "un gestor")}`
            : `Asignado a ${resolvePersonLabel(assignment.assignedToUserId, "usuario asignado")}`;

          return (
            <article className="workflow-card" key={assignment.assignmentId}>
              <div className="workflow-card-body">
                <strong>{displayFilename}</strong>
                <p
                  style={{
                    display: "flex",
                    alignItems: "center",
                    gap: "6px",
                    flexWrap: "wrap",
                    margin: "4px 0",
                  }}
                >
                  <span>Estado:</span>
                  <span
                    className={`status-badge status-${assignment.status.toLowerCase()}`}
                  >
                    {STATUS_LABELS[assignment.status] || assignment.status}
                  </span>
                  {overdue && (
                    <span className="status-badge status-rejected">
                      Vencida
                    </span>
                  )}
                  {assignment.dueAt
                    ? ` · vence ${formatDate(assignment.dueAt)}`
                    : ""}
                </p>
                <span>{personCopy}</span>
                {assignment.rejectionReason && (
                  <p className="workflow-detail-note">
                    <strong>Motivo del rechazo:</strong>{" "}
                    {assignment.rejectionReason}
                  </p>
                )}
                {hasConformity && (
                  <p className="workflow-conformity-note">
                    <CheckCircle2 size={14} aria-hidden="true" />
                    <span>
                      Conformidad interna auditable
                      {assignment.signedAt
                        ? ` · ${formatDate(assignment.signedAt)}`
                        : ""}
                    </span>
                  </p>
                )}
              </div>
              <div className="workflow-actions">
                {onPreview && (
                  <button
                    className="action-button-secondary"
                    type="button"
                    onClick={() => onPreview(assignment)}
                  >
                    <Eye size={14} aria-hidden="true" /> Ver documento
                  </button>
                )}
                {onViewHistory && (
                  <button
                    className="action-button-secondary"
                    type="button"
                    onClick={() => onViewHistory(assignment)}
                  >
                    <History size={14} aria-hidden="true" />{" "}
                    {hasConformity ? "Comprobante" : "Historial"}
                  </button>
                )}
                {assignment.allowDownload && (
                  <button
                    className="action-button-secondary"
                    type="button"
                    onClick={() => onDownload(assignment)}
                  >
                    Descargar
                  </button>
                )}
                {isAssigned && canReviewDecision && (
                  <button
                    className="action-button-secondary"
                    type="button"
                    onClick={() => onAction(assignment, "reject")}
                  >
                    Rechazar
                  </button>
                )}
                {isAssigned && canConform && (
                  <button
                    className="action-button-secondary"
                    type="button"
                    onClick={() => onAction(assignment, "sign")}
                  >
                    Registrar conformidad
                  </button>
                )}
                {isAssigned && canReviewDecision && (
                  <button
                    className="action-button-primary"
                    type="button"
                    onClick={() => onAction(assignment, "accept")}
                  >
                    Aprobar
                  </button>
                )}
                {!isAssigned && canCancel && (
                  <button
                    className="action-button-secondary"
                    type="button"
                    onClick={() => onAction(assignment, "cancel")}
                  >
                    Cancelar
                  </button>
                )}
              </div>
            </article>
          );
        })}
        {!filteredAssignments.length && !pagination.loading && (
          <div className="empty-documents">
            {assignments.length > 0
              ? "No hay asignaciones que coincidan con el estado seleccionado."
              : isAssigned
                ? "No tienes documentos asignados."
                : "Aún no gestionas asignaciones."}
          </div>
        )}
      </div>
      <WorkflowPagination page={pagination} />
    </section>
  );
}

const EVENT_ACTION_LABELS: Record<string, string> = {
  ASSIGNED: "Documento asignado",
  VIEWED: "Documento visualizado",
  ACCEPTED: "Asignación aprobada",
  APPROVED: "Asignación aprobada",
  REJECTED: "Asignación rechazada",
  SIGNED: "Conformidad interna registrada",
  CANCELLED: "Asignación cancelada",
  EXPIRED: "Asignación vencida",
};

export function AssignmentHistoryModal({
  assignment,
  events,
  loading,
  error,
  usersById,
  onClose,
}: {
  assignment: Assignment | null;
  events: AssignmentEvent[];
  loading: boolean;
  error: string;
  usersById?: Map<string, string>;
  onClose: () => void;
}) {
  const [copiedReceipt, setCopiedReceipt] = useState(false);
  if (!assignment) return null;

  const signedEvent = [...events]
    .reverse()
    .find((ev) => ev.action === "SIGNED");
  const signedMeta = signedEvent?.metadata || {};
  const hasConformity =
    assignment.status === "SIGNED" || Boolean(assignment.signedAt);

  const receiptText = hasConformity
    ? [
        "COMPROBANTE DE CONFORMIDAD INTERNA AUDITABLE · KRONDOCS",
        `Documento: ${assignment.filename || "Documento asignado"}`,
        `Destinatario: ${usersById?.get(assignment.assignedToUserId) || assignment.assignedToUserId}`,
        `Fecha UTC: ${String(signedMeta.recorded_at_utc || assignment.signedAt || "")}`,
        signedMeta.version_number
          ? `Versión: v${String(signedMeta.version_number)}`
          : null,
        signedMeta.lifecycle_status
          ? `Vigencia: ${String(signedMeta.lifecycle_status)}`
          : null,
        signedMeta.document_sha256
          ? `Huella SHA-256: ${String(signedMeta.document_sha256)}`
          : null,
      ]
        .filter(Boolean)
        .join("\n")
    : "";

  async function handleCopyReceipt() {
    if (!receiptText || !navigator.clipboard) return;
    try {
      await navigator.clipboard.writeText(receiptText);
      setCopiedReceipt(true);
      window.setTimeout(() => setCopiedReceipt(false), 2000);
    } catch {
      setCopiedReceipt(false);
    }
  }

  return (
    <div
      className="move-document-backdrop"
      onClick={(event) => event.target === event.currentTarget && onClose()}
    >
      <ModalDialog
        className="move-document-modal"
        aria-labelledby="assignment-history-title"
        onClose={onClose}
      >
        <header>
          <div>
            <p>Historial de trazabilidad</p>
            <h3 id="assignment-history-title">
              {assignment.filename || "Documento asignado"}
            </h3>
          </div>
          <button
            className="icon-action-button"
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
          >
            <X size={17} aria-hidden="true" />
          </button>
        </header>
        <div className="assign-document-form">
          {hasConformity && (
            <div className="conformity-notice-box">
              <div
                style={{
                  display: "flex",
                  justifyContent: "space-between",
                  alignItems: "center",
                  gap: 8,
                  flexWrap: "wrap",
                }}
              >
                <strong>Comprobante de conformidad interna</strong>
                <button
                  type="button"
                  className="action-button-secondary"
                  onClick={() => void handleCopyReceipt()}
                >
                  {copiedReceipt ? (
                    <>
                      <Check size={14} aria-hidden="true" /> Copiado
                    </>
                  ) : (
                    <>
                      <Copy size={14} aria-hidden="true" /> Copiar comprobante
                    </>
                  )}
                </button>
              </div>
              <ul>
                <li>
                  Destinatario:{" "}
                  <strong>
                    {usersById?.get(assignment.assignedToUserId) ||
                      "Usuario asignado"}
                  </strong>
                </li>
                <li>
                  Fecha registrada:{" "}
                  <strong>
                    {formatDate(
                      String(
                        signedMeta.recorded_at_utc || assignment.signedAt || "",
                      ),
                    )}
                  </strong>
                </li>
                {Boolean(signedMeta.version_number) && (
                  <li>
                    Versión confirmada:{" "}
                    <strong>v{String(signedMeta.version_number)}</strong>
                  </li>
                )}
                {Boolean(signedMeta.document_sha256) && (
                  <li>
                    Huella SHA-256:{" "}
                    <code style={{ wordBreak: "break-all" }}>
                      {String(signedMeta.document_sha256)}
                    </code>
                  </li>
                )}
              </ul>
            </div>
          )}

          {loading && <p role="status">Cargando historial…</p>}
          {error && (
            <p className="reject-reason-error" role="alert">
              {error}
            </p>
          )}
          {!loading && !error && events.length === 0 && (
            <p className="conformity-notice-footnote">
              No hay eventos registrados para esta asignación.
            </p>
          )}
          {!loading && events.length > 0 && (
            <ul className="ui-list">
              {events.map((ev) => (
                <li key={ev.eventId}>
                  <strong>{EVENT_ACTION_LABELS[ev.action] || ev.action}</strong>{" "}
                  · {formatDate(ev.createdAt)}
                  {usersById?.get(ev.actorUserId)
                    ? ` · ${usersById.get(ev.actorUserId)}`
                    : ""}
                  {ev.reason ? (
                    <div className="conformity-notice-footnote">
                      Motivo: {ev.reason}
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
          <footer>
            <button type="button" onClick={onClose}>
              Cerrar
            </button>
          </footer>
        </div>
      </ModalDialog>
    </div>
  );
}

export function WorkflowPagination({ page }: { page: WorkflowPage }) {
  if (page.loading) return <p role="status">Cargando…</p>;
  return (
    <div className="workflow-actions">
      {page.error && (
        <button
          type="button"
          className="action-button-secondary"
          onClick={page.reload}
        >
          Reintentar
        </button>
      )}
      {page.hasMore && (
        <button
          type="button"
          className="action-button-secondary"
          onClick={page.loadMore}
        >
          Cargar más
        </button>
      )}
    </div>
  );
}

export function RejectAssignmentModal({
  assignment,
  isOpen,
  reason,
  error,
  busy,
  onChangeReason,
  onClose,
  onSubmit,
}: {
  assignment: Assignment | null;
  isOpen: boolean;
  reason: string;
  error: string;
  busy: boolean;
  onChangeReason: (value: string) => void;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  if (!isOpen || !assignment) return null;

  const trimmedLength = reason.trim().length;

  return (
    <div
      className="move-document-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <ModalDialog
        onClose={onClose}
        className="move-document-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="reject-assignment-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header>
          <div>
            <p>Rechazar asignación</p>
            <h3 id="reject-assignment-title">
              Documento {assignment.documentId.slice(0, 8)}
            </h3>
          </div>
          <button
            className="icon-action-button"
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            disabled={busy}
          >
            <X size={17} aria-hidden="true" />
          </button>
        </header>
        <form className="assign-document-form" onSubmit={onSubmit} noValidate>
          <label htmlFor="reject-reason-input" className="reject-reason-field">
            <span>Motivo del rechazo (obligatorio)</span>
            <textarea
              id="reject-reason-input"
              rows={4}
              maxLength={MAX_REJECTION_REASON_LENGTH}
              value={reason}
              onChange={(event) => onChangeReason(event.target.value)}
              placeholder="Indica qué observación o ajuste requiere el documento…"
              aria-describedby="reject-reason-help"
              aria-invalid={Boolean(error)}
              disabled={busy}
              required
            />
          </label>
          <div id="reject-reason-help" className="reject-reason-meta">
            <span>
              Mínimo {MIN_REJECTION_REASON_LENGTH} caracteres. Quedará visible
              en el historial y auditoría.
            </span>
            <span>
              {trimmedLength}/{MAX_REJECTION_REASON_LENGTH}
            </span>
          </div>
          {error && (
            <p role="alert" className="reject-reason-error">
              {error}
            </p>
          )}
          <footer>
            <button type="button" onClick={onClose} disabled={busy}>
              Cancelar
            </button>
            <button type="submit" disabled={busy}>
              {busy ? "Registrando…" : "Confirmar rechazo"}
            </button>
          </footer>
        </form>
      </ModalDialog>
    </div>
  );
}

export function ConformityModal({
  assignment,
  isOpen,
  busy,
  onClose,
  onConfirm,
}: {
  assignment: Assignment | null;
  isOpen: boolean;
  busy: boolean;
  onClose: () => void;
  onConfirm: () => void;
}) {
  if (!isOpen || !assignment) return null;

  return (
    <div
      className="move-document-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <ModalDialog
        onClose={onClose}
        className="move-document-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="conformity-modal-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header>
          <div>
            <p>Conformidad interna auditable</p>
            <h3 id="conformity-modal-title">
              Documento {assignment.documentId.slice(0, 8)}
            </h3>
          </div>
          <button
            className="icon-action-button"
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            disabled={busy}
          >
            <X size={17} aria-hidden="true" />
          </button>
        </header>
        <div className="assign-document-form">
          <div className="conformity-notice-box">
            <p>
              Al confirmar, KronDocs registrará tu{" "}
              <strong>conformidad interna auditable</strong> con:
            </p>
            <ul>
              <li>Tu usuario autenticado y hora exacta del servidor (UTC).</li>
              <li>
                La versión vigente y huella SHA-256 del documento (si está
                disponible).
              </li>
              <li>
                Registro persistente en el historial de la asignación y en
                auditoría.
              </li>
            </ul>
            <p className="conformity-notice-footnote">
              Este registro acredita conformidad interna dentro de la
              organización y no sustituye un certificado criptográfico externo.
            </p>
          </div>
          <footer>
            <button type="button" onClick={onClose} disabled={busy}>
              Cancelar
            </button>
            <button
              type="button"
              className="action-button-primary"
              onClick={onConfirm}
              disabled={busy}
            >
              {busy ? "Registrando…" : "Confirmar conformidad"}
            </button>
          </footer>
        </div>
      </ModalDialog>
    </div>
  );
}

export function AssignDocumentModal({
  document,
  form,
  isOpen,
  users,
  existingAssignments,
  onChange,
  onClose,
  onSubmit,
}: {
  document: DocumentItem | null;
  form: AssignmentForm;
  isOpen: boolean;
  users: Awaited<ReturnType<typeof listUsers>>;
  existingAssignments?: Assignment[];
  onChange: (form: AssignmentForm) => void;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  if (!isOpen) return null;

  const existingConformity = findExistingConformityAssignment(
    existingAssignments,
    document?.documentId,
    form.userId,
  );

  return (
    <div
      className="move-document-backdrop"
      role="presentation"
      onClick={onClose}
    >
      <ModalDialog
        onClose={onClose}
        className="move-document-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="assign-document-title"
        onClick={(event) => event.stopPropagation()}
      >
        <header>
          <div>
            <p>Asignar documento</p>
            <h3 id="assign-document-title">
              {document?.filename || "Documento"}
            </h3>
          </div>
          <button
            className="icon-action-button"
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
          >
            <X size={17} aria-hidden="true" />
          </button>
        </header>
        <form className="assign-document-form" onSubmit={onSubmit}>
          <label>
            Usuario destino
            <select
              value={form.userId}
              onChange={(event) =>
                onChange({ ...form, userId: event.target.value })
              }
              required
            >
              <option value="">Selecciona usuario</option>
              {users
                .filter((user) => user.isActive !== false)
                .map((user) => {
                  const fullName =
                    `${user.firstName || ""} ${user.lastName || ""}`.trim();
                  return (
                    <option key={user.id} value={user.id}>
                      {fullName
                        ? `${fullName} (@${user.username})`
                        : user.username}
                      {user.email ? ` - ${user.email}` : ""}
                    </option>
                  );
                })}
            </select>
          </label>
          {existingConformity && (
            <div role="alert" className="assignment-reassign-warning">
              <AlertTriangle size={16} aria-hidden="true" />
              <div>
                <strong>
                  Este usuario ya registró conformidad para este documento
                  {existingConformity.signedAt
                    ? ` (${formatDate(existingConformity.signedAt)})`
                    : ""}
                  .
                </strong>
                <p>
                  Si continúas con la reasignación, el estado volverá a
                  Pendiente y quedará constancia de la conformidad previa en el
                  historial de auditoría.
                </p>
              </div>
            </div>
          )}
          <label>
            Vencimiento
            <input
              type="datetime-local"
              value={form.dueAt}
              onChange={(event) =>
                onChange({ ...form, dueAt: event.target.value })
              }
            />
          </label>
          <label className="assign-checkbox">
            <input
              type="checkbox"
              checked={form.allowDownload}
              onChange={(event) =>
                onChange({ ...form, allowDownload: event.target.checked })
              }
            />
            Permitir descarga
          </label>
          <footer>
            <button type="button" onClick={onClose}>
              Cancelar
            </button>
            <button type="submit">
              {existingConformity ? "Reasignar igualmente" : "Asignar"}
            </button>
          </footer>
        </form>
      </ModalDialog>
    </div>
  );
}
