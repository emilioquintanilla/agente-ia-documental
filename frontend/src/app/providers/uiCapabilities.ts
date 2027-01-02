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

  const rawPermissions = user?.permissions || [];
  const hasExplicitPermission = (permission: string) =>
    rawPermissions.includes(permission);

  const canUseChat = effectiveSimulating
    ? hasExplicitPermission("use_chat") || hasExplicitPermission("*")
    : isSuperuser || hasTenantPermission(user, "use_chat");
  const canUseIntegrations = effectiveSimulating
    ? false
    : isSuperuser || hasTenantPermission(user, "use_google_drive");

  const realCanAdmin = isRealAdmin;
  const realCanManageAiSettings =
    isSuperuser || hasTenantPermission(user, "manage_ai_settings");

  const canAdmin = effectiveSimulating ? false : realCanAdmin;
  const canManageAiSettings = effectiveSimulating
    ? false
    : realCanManageAiSettings;
  const showAdminSection = canAdmin || canManageAiSettings;

  const canUploadDocuments = effectiveSimulating
    ? false
    : isRealAdmin || hasTenantPermission(user, "upload_documents");
  const canManageDocuments = effectiveSimulating
    ? false
    : isRealAdmin || hasTenantPermission(user, "manage_documents");
  const canAssignDocuments = effectiveSimulating
    ? false
    : isRealAdmin || hasTenantPermission(user, "assign_documents");
  const canDownloadDocuments = effectiveSimulating
    ? hasExplicitPermission("download_documents") || hasExplicitPermission("*")
    : isRealAdmin || hasTenantPermission(user, "download_documents");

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
