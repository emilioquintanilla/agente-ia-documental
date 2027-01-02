export interface AuditActionOption {
  value: string;
  label: string;
}

const AUDIT_ACTION_LABELS: Record<string, string> = {
  DOCUMENT_UPLOADED: "Carga de documento",
  DOCUMENT_DOWNLOADED: "Descarga de documento",
  DOCUMENT_DELETED: "Eliminación de documento",
  DOCUMENT_RENAMED: "Renombrado de documento",
  DOCUMENT_LIFECYCLE_UPDATED: "Cambio de vigencia",
  DOCUMENT_VERSION_CREATED: "Nueva versión creada",
  DOCUMENT_MARKDOWN_EDITED: "Edición de Markdown",
  DOCUMENT_REPROCESSED: "Reprocesamiento documental",
  DOCUMENT_ASSIGNED: "Asignación de documento",
  DOCUMENT_REASSIGNED: "Reasignación de documento",
  DOCUMENT_SIGNED: "Conformidad interna registrada",
  DOCUMENT_ASSIGNMENT_ACCEPTED: "Aprobación de asignación",
  DOCUMENT_ASSIGNMENT_REJECTED: "Rechazo de asignación",
  DOCUMENT_ASSIGNMENT_SIGNED: "Conformidad interna registrada",
  DOCUMENT_ASSIGNMENT_CANCELLED: "Cancelación de asignación",
  ai_settings_write: "Actualización de configuración IA",
  ai_settings_test: "Prueba de conexión IA",
  ai_settings_revoke: "Revocación de clave IA",
  ai_provider_switch: "Cambio de proveedor IA",
  ai_ollama_settings_write: "Actualización de configuración Ollama local",
  ai_ollama_pull: "Descarga de modelo Ollama local",
  ai_ollama_test: "Prueba de conexión Ollama local",
  patch_config: "Actualización de parámetros IA",
  put_credentials: "Actualización de credenciales IA",
  delete_credentials: "Revocación de credenciales IA",
  patch_document_parser_tier: "Cambio de nivel de conversión",
  document_parser_tier_updated: "Cambio de nivel de conversión",
  "auth.register": "Registro de cuenta",
  "auth.initial_bootstrap_register": "Configuración inicial de administrador",
  "auth.cookie_login": "Inicio de sesión",
  "auth.google_login": "Inicio de sesión con Google",
  tenant_created: "Creación de organización",
  tenant_updated: "Edición de organización",
  tenant_status_changed: "Cambio de estado de organización",
  tenant_deleted: "Eliminación de organización",
  tenant_area_created: "Creación de área",
  tenant_area_updated: "Edición de área",
  tenant_area_status_changed: "Cambio de estado de área",
  tenant_area_deleted: "Eliminación de área",
  tenant_group_created: "Creación de grupo",
  tenant_group_updated: "Actualización de permisos de grupo",
  tenant_group_status_changed: "Cambio de estado de grupo",
  tenant_group_deleted: "Eliminación de grupo",
  tenant_user_provisioned: "Alta de usuario",
  tenant_user_updated: "Edición de usuario y rol",
  tenant_user_status_changed: "Cambio de estado de usuario",
  tenant_user_deleted: "Eliminación de cuenta de prueba",
  tenant_user_groups_updated: "Actualización de grupos de usuario",
  tenant_user_password_reset: "Restablecimiento asistido de contraseña",
  tenant_user_group_assigned: "Asignación de grupo a usuario",
  password_changed: "Cambio de contraseña",
};

const AUDIT_RESOURCE_LABELS: Record<string, string> = {
  document: "Documento",
  document_assignment: "Asignación documental",
  tenant_integration: "Integración IA",
  tenant: "Organización",
  tenant_area: "Área",
  tenant_group: "Grupo",
  user: "Usuario",
  auth: "Sesión",
};

const AUDIT_METADATA_ORDER = [
  "document_id",
  "version_number",
  "lifecycle_status",
  "conformity_mode",
  "document_sha256",
  "recorded_at_utc",
  "previous_status",
  "status",
  "role",
  "previous_role",
  "is_active",
  "had_conformity",
  "previous_signed_at",
  "reason",
  "updated",
];

const AUDIT_METADATA_LABELS: Record<string, string> = {
  document_id: "ID de documento",
  version_number: "Versión del documento",
  lifecycle_status: "Vigencia",
  conformity_mode: "Tipo de conformidad",
  document_sha256: "Huella SHA-256",
  recorded_at_utc: "Hora UTC registrada",
  previous_status: "Estado anterior",
  status: "Estado actual",
  role: "Rol",
  previous_role: "Rol anterior",
  is_active: "Cuenta activa",
  previous_is_active: "Cuenta activa previa",
  changed_fields: "Campos modificados",
  assisted_by_admin: "Restablecimiento asistido",
  had_conformity: "Tenía conformidad previa",
  previous_signed_at: "Conformidad anterior",
  reason: "Motivo",
  updated: "Reasignación",
};

const AUDIT_ENUM_VALUES: Record<string, string> = {
  INTERNAL_AUDITABLE: "Conformidad interna auditable",
  ACTIVE: "Vigente",
  INACTIVE: "Inactivo",
  DRAFT: "Borrador",
  SUPERSEDED: "Superado",
  PENDING: "Pendiente",
  VIEWED: "Visto",
  ACCEPTED: "Aprobado",
  APPROVED: "Aprobado",
  SIGNED: "Conformidad registrada",
  REJECTED: "Rechazado",
  CANCELLED: "Cancelado",
  EXPIRED: "Vencido",
  TENANT_ADMIN: "Administrador de organización",
  LEADER: "Líder de área",
  USER: "Usuario",
};

export const AUDIT_FILTER_OPTIONS: AuditActionOption[] = [
  { value: "", label: "Todas las acciones" },
  { value: "tenant_user_provisioned", label: "Alta de usuario" },
  { value: "tenant_user_updated", label: "Edición de usuario y rol" },
  { value: "tenant_user_status_changed", label: "Cambio de estado de usuario" },
  {
    value: "tenant_user_groups_updated",
    label: "Actualización de grupos de usuario",
  },
  {
    value: "tenant_user_password_reset",
    label: "Restablecimiento asistido de contraseña",
  },
  { value: "DOCUMENT_RENAMED", label: "Renombrado de documento" },
  { value: "DOCUMENT_LIFECYCLE_UPDATED", label: "Cambio de vigencia" },
  { value: "DOCUMENT_VERSION_CREATED", label: "Nueva versión creada" },
  { value: "DOCUMENT_MARKDOWN_EDITED", label: "Edición de Markdown" },
  { value: "DOCUMENT_REPROCESSED", label: "Reprocesamiento documental" },
  {
    value: "DOCUMENT_ASSIGNMENT_SIGNED",
    label: "Conformidad interna registrada",
  },
  { value: "DOCUMENT_ASSIGNMENT_REJECTED", label: "Rechazo de asignación" },
  { value: "DOCUMENT_REASSIGNED", label: "Reasignación de documento" },
  { value: "ai_settings_write", label: "Actualización de configuración IA" },
  {
    value: "document_parser_tier_updated",
    label: "Cambio de nivel de conversión",
  },
];

export function formatAuditActionLabel(action: string): string {
  const key = (action || "").trim();
  if (!key) return "Evento del sistema";
  if (AUDIT_ACTION_LABELS[key]) return AUDIT_ACTION_LABELS[key];
  const lower = key.toLowerCase();
  if (AUDIT_ACTION_LABELS[lower]) return AUDIT_ACTION_LABELS[lower];
  return key
    .replace(/[._-]+/g, " ")
    .replace(/\b\w/g, (ch) => ch.toLocaleUpperCase("es"));
}

export function formatAuditResourceLabel(resourceType: string): string {
  const key = (resourceType || "").trim().toLowerCase();
  if (!key) return "Sistema";
  return AUDIT_RESOURCE_LABELS[key] || resourceType;
}

export function formatAuditMetadataEntries(
  metadata: Record<string, unknown> | null | undefined,
): Array<{ key: string; label: string; value: string }> {
  if (!metadata || typeof metadata !== "object") return [];
  const entries = Object.entries(metadata).filter(
    ([, val]) => val !== null && val !== undefined && val !== "",
  );
  entries.sort(([keyA], [keyB]) => {
    const idxA = AUDIT_METADATA_ORDER.indexOf(keyA);
    const idxB = AUDIT_METADATA_ORDER.indexOf(keyB);
    if (idxA !== -1 && idxB !== -1) return idxA - idxB;
    if (idxA !== -1) return -1;
    if (idxB !== -1) return 1;
    return keyA.localeCompare(keyB);
  });
  return entries.map(([key, raw]) => {
    const label = AUDIT_METADATA_LABELS[key] || key.replace(/_/g, " ");
    let value: string;
    if (typeof raw === "boolean") {
      value = raw ? "Sí" : "No";
    } else if (key === "version_number" && typeof raw === "number") {
      value = `v${raw}`;
    } else if (typeof raw === "string" && AUDIT_ENUM_VALUES[raw]) {
      value = AUDIT_ENUM_VALUES[raw];
    } else if (typeof raw === "object") {
      value = JSON.stringify(raw);
    } else {
      value = String(raw);
    }
    return { key, label, value };
  });
}

export function formatLocalAuditDate(isoDate: string): {
  local: string;
  utc: string;
} {
  const raw = (isoDate || "").trim();
  if (!raw) return { local: "—", utc: "—" };
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) {
    return { local: raw, utc: raw };
  }
  const local = new Intl.DateTimeFormat("es", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(parsed);
  return {
    local,
    utc: parsed
      .toISOString()
      .replace("T", " ")
      .replace(/\.\d+Z$/, " UTC"),
  };
}

export function summarizeAuditMetadata(
  metadata: Record<string, unknown> | null | undefined,
): string {
  if (!metadata || typeof metadata !== "object") return "Sin detalle adicional";
  const entries = Object.entries(metadata).filter(
    ([, val]) => val !== null && val !== undefined && val !== "",
  );
  if (entries.length === 0) return "Sin detalle adicional";
  if (metadata.previous_filename && metadata.new_filename) {
    return `${String(metadata.previous_filename)} → ${String(metadata.new_filename)}`;
  }
  if (metadata.previous_lifecycle_status && metadata.new_lifecycle_status) {
    const prevKey = String(metadata.previous_lifecycle_status);
    const nextKey = String(metadata.new_lifecycle_status);
    return `${AUDIT_ENUM_VALUES[prevKey] || prevKey} → ${AUDIT_ENUM_VALUES[nextKey] || nextKey}`;
  }
  if (metadata.conformity_mode) {
    const versionPart = metadata.version_number
      ? `v${String(metadata.version_number)} · `
      : "";
    return `${versionPart}Conformidad interna auditable`;
  }
  if (metadata.had_conformity === true) {
    return "Reasignación (tenía conformidad previa)";
  }
  if (metadata.reason) {
    return `Motivo: ${String(metadata.reason).slice(0, 64)}`;
  }
  if (metadata.provider) {
    return `Proveedor: ${String(metadata.provider)}`;
  }
  if (metadata.filename) {
    return String(metadata.filename);
  }
  const [firstKey, firstVal] = entries[0];
  const valStr =
    typeof firstVal === "object" ? JSON.stringify(firstVal) : String(firstVal);
  return `${firstKey}: ${valStr.slice(0, 64)}`;
}
