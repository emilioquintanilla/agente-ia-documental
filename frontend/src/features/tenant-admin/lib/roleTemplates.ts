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
  sign_documents: "Firmar documentos",
  manage_documents: "Editar, versionar y eliminar documentos",
  manage_users: "Gestionar usuarios",
  manage_areas: "Gestionar áreas",
  manage_groups: "Gestionar grupos y permisos",
  use_chat: "Usar Chat IA y Studio",
  use_google_drive: "Conectar Google Drive",
  use_sharepoint: "Conectar SharePoint",
  view_audit_logs: "Ver auditoría de seguridad",
  manage_ai_settings: "Configurar motor IA y conversión",
};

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
