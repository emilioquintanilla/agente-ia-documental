export interface AuditActionOption {
  value: string;
  label: string;
}

const AUDIT_ACTION_LABELS: Record<string, string> = {
  DOCUMENT_UPLOADED: "Carga de documento",
  DOCUMENT_DELETED: "Eliminación de documento",
  DOCUMENT_RENAMED: "Renombrado de documento",
  DOCUMENT_LIFECYCLE_UPDATED: "Cambio de vigencia",
  DOCUMENT_VERSION_CREATED: "Nueva versión creada",
  DOCUMENT_MARKDOWN_EDITED: "Edición de Markdown",
  DOCUMENT_REPROCESSED: "Reprocesamiento documental",
  DOCUMENT_ASSIGNED: "Asignación de documento",
  DOCUMENT_SIGNED: "Firma de documento",
  ai_settings_write: "Actualización de configuración IA",
  ai_settings_test: "Prueba de conexión IA",
  ai_settings_revoke: "Revocación de clave IA",
  ai_provider_switch: "Cambio de proveedor IA",
  document_parser_tier_updated: "Cambio de nivel de conversión",
  tenant_created: "Creación de organización",
  tenant_area_created: "Creación de área",
  tenant_group_created: "Creación de grupo",
  tenant_group_updated: "Actualización de permisos de grupo",
  tenant_user_provisioned: "Alta de usuario",
  tenant_user_group_assigned: "Asignación de grupo a usuario",
  password_changed: "Cambio de contraseña",
};

const AUDIT_RESOURCE_LABELS: Record<string, string> = {
  document: "Documento",
  tenant_integration: "Integración IA",
  tenant: "Organización",
  tenant_area: "Área",
  tenant_group: "Grupo",
  user: "Usuario",
  auth: "Sesión",
};

export const AUDIT_FILTER_OPTIONS: AuditActionOption[] = [
  { value: "", label: "Todas las acciones" },
  { value: "DOCUMENT_RENAMED", label: "Renombrado de documento" },
  { value: "DOCUMENT_LIFECYCLE_UPDATED", label: "Cambio de vigencia" },
  { value: "DOCUMENT_VERSION_CREATED", label: "Nueva versión creada" },
  { value: "DOCUMENT_MARKDOWN_EDITED", label: "Edición de Markdown" },
  { value: "DOCUMENT_REPROCESSED", label: "Reprocesamiento documental" },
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
    return `${String(metadata.previous_lifecycle_status)} → ${String(metadata.new_lifecycle_status)}`;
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
