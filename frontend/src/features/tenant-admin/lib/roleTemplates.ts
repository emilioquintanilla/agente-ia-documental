export interface PermissionCategory {
  id: string;
  label: string;
  permissions: readonly string[];
}

export interface RoleTemplatePreset {
  id: string;
  label: string;
  description: string;
  permissions: readonly string[];
}

export const PERMISSION_LABELS: Record<string, string> = {
  view_documents: "Ver documentos",
  upload_documents: "Subir documentos",
  download_documents: "Descargar originales",
  assign_documents: "Asignar documentos",
  approve_documents: "Aprobar documentos",
  reject_documents: "Rechazar documentos",
  sign_documents: "Registrar conformidad",
  manage_documents: "Editar, versionar y eliminar documentos",
  manage_users: "Gestionar usuarios",
  manage_areas: "Gestionar áreas",
  manage_groups: "Gestionar grupos y permisos",
  use_chat: "Usar Chat IA y Studio",
  use_google_drive: "Conectar Google Drive",
  use_sharepoint: "Conectar SharePoint",
  view_audit_logs: "Ver auditoría de seguridad",
  manage_ai_settings: "Configurar motor IA y conversión",
  "tenant.manage": "Administrar organización",
  "tenant.users.create": "Crear y gestionar usuarios",
  "tenant.users.assign_area": "Asignar áreas a usuarios",
  "tenant.areas.manage": "Gestionar áreas",
  "documents.upload": "Subir documentos",
  "documents.view_all_tenant": "Ver todos los documentos de la organización",
  "documents.view_managed": "Ver documentos gestionados",
  "documents.view_assigned": "Ver documentos asignados",
  "documents.download_assigned": "Descargar documentos autorizados",
  "documents.assign": "Asignar documentos",
  "documents.accept": "Aprobar asignaciones",
  "documents.reject": "Rechazar asignaciones",
  "documents.sign": "Registrar conformidad",
  "documents.delete": "Eliminar documentos",
  "documents.export": "Exportar respuestas y documentos",
};

export const TENANT_ROLE_LABELS: Record<string, string> = {
  TENANT_ADMIN: "Administrador de organización",
  LEADER: "Líder de área",
  USER: "Usuario",
  SUPERADMIN: "Superadministrador",
};

export const TENANT_ROLE_OPTIONS = [
  { value: "TENANT_ADMIN", label: TENANT_ROLE_LABELS.TENANT_ADMIN },
  { value: "LEADER", label: TENANT_ROLE_LABELS.LEADER },
  { value: "USER", label: TENANT_ROLE_LABELS.USER },
] as const;

export function formatTenantRoleLabel(role: string | null | undefined): string {
  const key = (role || "").trim().toUpperCase();
  return TENANT_ROLE_LABELS[key] || "Usuario";
}

export const TENANT_ROLE_BASE_PERMISSIONS: Record<string, readonly string[]> = {
  TENANT_ADMIN: [
    "tenant.manage",
    "tenant.users.create",
    "tenant.users.assign_area",
    "tenant.areas.manage",
    "manage_ai_settings",
    "documents.upload",
    "documents.view_all_tenant",
    "documents.download_assigned",
    "documents.assign",
    "documents.accept",
    "documents.reject",
    "documents.sign",
    "documents.delete",
    "documents.export",
  ],
  LEADER: [
    "documents.upload",
    "documents.view_managed",
    "documents.download_assigned",
    "documents.assign",
    "documents.accept",
    "documents.reject",
    "documents.sign",
    "documents.export",
  ],
  USER: [
    "documents.upload",
    "documents.view_assigned",
    "documents.download_assigned",
    "documents.accept",
    "documents.reject",
    "documents.sign",
  ],
};

export function computeEffectivePermissionLabels(
  role: string,
  selectedGroupIds: readonly string[],
  groups: readonly { groupId: string; permissions: readonly string[] }[],
): string[] {
  const selectedSet = new Set(selectedGroupIds);
  const labels = new Set<string>();
  for (const perm of TENANT_ROLE_BASE_PERMISSIONS[role] || []) {
    labels.add(PERMISSION_LABELS[perm] || perm);
  }
  for (const group of groups) {
    if (!selectedSet.has(group.groupId)) continue;
    for (const perm of group.permissions) {
      labels.add(PERMISSION_LABELS[perm] || perm);
    }
  }
  return Array.from(labels);
}

export const PERMISSION_CATEGORIES: readonly PermissionCategory[] = [
  {
    id: "documents",
    label: "Documentos",
    permissions: [
      "view_documents",
      "upload_documents",
      "download_documents",
      "manage_documents",
      "assign_documents",
      "approve_documents",
      "reject_documents",
      "sign_documents",
    ],
  },
  {
    id: "chat_studio",
    label: "Chat y Studio",
    permissions: ["use_chat"],
  },
  {
    id: "integrations",
    label: "Integraciones",
    permissions: ["use_google_drive", "use_sharepoint"],
  },
  {
    id: "governance",
    label: "Gobernanza",
    permissions: [
      "manage_users",
      "manage_areas",
      "manage_groups",
      "view_audit_logs",
      "manage_ai_settings",
    ],
  },
];

export const ROLE_TEMPLATES: readonly RoleTemplatePreset[] = [
  {
    id: "reader",
    label: "Lector",
    description: "Consulta documentos vigentes y usa el Chat y Studio.",
    permissions: ["view_documents", "download_documents", "use_chat"],
  },
  {
    id: "editor",
    label: "Editor Documental",
    description: "Sube, renombra, versiona, asigna y organiza documentos.",
    permissions: [
      "view_documents",
      "upload_documents",
      "download_documents",
      "manage_documents",
      "assign_documents",
      "approve_documents",
      "reject_documents",
      "sign_documents",
      "use_chat",
      "use_google_drive",
    ],
  },
  {
    id: "auditor",
    label: "Auditor",
    description: "Consulta documentos y revisa la bitácora de auditoría.",
    permissions: [
      "view_documents",
      "download_documents",
      "use_chat",
      "view_audit_logs",
    ],
  },
  {
    id: "admin",
    label: "Administrador",
    description:
      "Control integral de documentos, organización, IA y auditoría.",
    permissions: [
      "view_documents",
      "upload_documents",
      "download_documents",
      "manage_documents",
      "assign_documents",
      "approve_documents",
      "reject_documents",
      "sign_documents",
      "use_chat",
      "use_google_drive",
      "use_sharepoint",
      "manage_users",
      "manage_areas",
      "manage_groups",
      "view_audit_logs",
      "manage_ai_settings",
    ],
  },
];

export function filterTemplatePermissions(
  preset: RoleTemplatePreset,
  allowedOptions: readonly string[],
): string[] {
  const allowedSet = new Set(allowedOptions);
  return preset.permissions.filter((perm) => allowedSet.has(perm));
}
