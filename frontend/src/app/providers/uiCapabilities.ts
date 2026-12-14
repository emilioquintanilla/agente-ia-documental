import {
  hasTenantPermission,
  isTenantAdmin,
} from "@/entities/auth/model/auth.user.ts";
import type { AuthUser } from "@/entities/auth/model/types.ts";
import type { Profile } from "@/features/profile/model/types.ts";

export type RoleBadgeLabel = "SuperAdmin" | "Admin" | "Usuario";

export interface UiCapabilities {
  isSuperuser: boolean;
  isRealAdmin: boolean;
  canSimulateUserView: boolean;
  simulatingUserView: boolean;
  roleLabel: RoleBadgeLabel;
  effectiveRoleLabel: RoleBadgeLabel;
  canUseChat: boolean;
  canUseIntegrations: boolean;
  canAdmin: boolean;
  canManageAiSettings: boolean;
  showAdminSection: boolean;
  canUploadDocuments: boolean;
  canManageDocuments: boolean;
  canAssignDocuments: boolean;
  canDownloadDocuments: boolean;
}

export function computeUiCapabilities(
  user?: AuthUser | null,
  profile?: Profile | null,
  simulatingUserView = false,
): UiCapabilities {
  const isSuperuser = Boolean(user?.isSuperuser || profile?.is_superuser);
  const isRealAdmin = isSuperuser || isTenantAdmin(user);
  const canSimulateUserView = isRealAdmin;
  const effectiveSimulating = canSimulateUserView && simulatingUserView;

  const roleLabel: RoleBadgeLabel = isSuperuser
    ? "SuperAdmin"
    : isRealAdmin
      ? "Admin"
      : "Usuario";
  const effectiveRoleLabel: RoleBadgeLabel = effectiveSimulating
    ? "Usuario"
    : roleLabel;

  const canUseChat = isSuperuser || hasTenantPermission(user, "use_chat");
  const canUseIntegrations =
    isSuperuser ||
    hasTenantPermission(user, "use_google_drive") ||
    hasTenantPermission(user, "use_sharepoint");

  const realCanAdmin = isRealAdmin;
  const realCanManageAiSettings =
    isSuperuser || hasTenantPermission(user, "manage_ai_settings");

  const canAdmin = effectiveSimulating ? false : realCanAdmin;
  const canManageAiSettings = effectiveSimulating
    ? false
    : realCanManageAiSettings;
  const showAdminSection = canAdmin || canManageAiSettings;

  const canUploadDocuments =
    (!effectiveSimulating && isRealAdmin) ||
    hasTenantPermission(user, "upload_documents");
  const canManageDocuments =
    (!effectiveSimulating && isRealAdmin) ||
    hasTenantPermission(user, "manage_documents");
  const canAssignDocuments =
    (!effectiveSimulating && isRealAdmin) ||
    hasTenantPermission(user, "assign_documents");
  const canDownloadDocuments =
    (!effectiveSimulating && isRealAdmin) ||
    hasTenantPermission(user, "download_documents");

  return {
    isSuperuser,
    isRealAdmin,
    canSimulateUserView,
    simulatingUserView: effectiveSimulating,
    roleLabel,
    effectiveRoleLabel,
    canUseChat,
    canUseIntegrations,
    canAdmin,
    canManageAiSettings,
    showAdminSection,
    canUploadDocuments,
    canManageDocuments,
    canAssignDocuments,
    canDownloadDocuments,
  };
}
