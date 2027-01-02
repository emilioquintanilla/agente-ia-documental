import { useUiCapabilities } from "@/app/providers/UiCapabilitiesProvider.tsx";
import type { AuthUser } from "@/entities/auth/model/types.ts";
import {
  formatTenantRoleLabel,
  PERMISSION_LABELS,
} from "@/features/tenant-admin/lib/roleTemplates.ts";

export function ProfilePermissions({ user }: { user: AuthUser }) {
  const capabilities = useUiCapabilities();
  const membership = user?.tenantMemberships?.find(
    (item) => String(item.tenant_id) === String(user.activeTenantId),
  );
  const rawPermissions = [
    ...new Set(
      (user?.permissions || []).filter(
        (item): item is string =>
          typeof item === "string" && item !== "use_sharepoint",
      ),
    ),
  ];

  const readablePermissions = capabilities.simulatingUserView
    ? [
        ...(capabilities.canUseChat
          ? ["Usar el chat documental y Studio"]
          : []),
        ...(capabilities.canDownloadDocuments
          ? ["Ver y descargar documentos autorizados"]
          : ["Ver documentos autorizados"]),
      ]
    : rawPermissions.includes("*")
      ? ["Acceso administrativo completo en la organización"]
      : rawPermissions
          .map((code) => PERMISSION_LABELS[code])
          .filter((label): label is string => Boolean(label))
          .sort((a, b) => a.localeCompare(b, "es"));

  const roleDisplay = capabilities.simulatingUserView
    ? "Usuario estándar (vista simulada)"
    : user?.activeTenantRole
      ? formatTenantRoleLabel(user.activeTenantRole)
      : capabilities.effectiveRoleLabel;

  return (
    <section
      className="profile-card profile-permissions"
      aria-label="Permisos efectivos de la sesión"
    >
      <div className="profile-card-header">
        <h3 id="profile-permissions-title">Detalle de alcance en el espacio</h3>
        <p>
          Resumen de los permisos asignados a tu cuenta en la organización
          activa.
        </p>
      </div>
      <dl>
        <dt>Organización activa</dt>
        <dd>{membership?.tenant_name || "Espacio principal"}</dd>
        <dt>Rol asignado</dt>
        <dd>{roleDisplay}</dd>
        <dt>Grupos de trabajo</dt>
        <dd>
          {capabilities.simulatingUserView
            ? "Simulación de usuario estándar"
            : membership?.groups?.join(", ") || "Sin grupos asignados"}
        </dd>
      </dl>
      {user?.isSuperuser && !capabilities.simulatingUserView && (
        <p>Tu cuenta cuenta con administración global sobre la plataforma.</p>
      )}
      {readablePermissions.length ? (
        <ul aria-label="Permisos efectivos">
          {readablePermissions.map((label) => (
            <li key={label}>{label}</li>
          ))}
        </ul>
      ) : (
        <p>No hay permisos adicionales asignados en esta sesión.</p>
      )}
      <p>
        Los cambios de rol o grupo se reflejan automáticamente al actualizar la
        sesión.
      </p>
    </section>
  );
}
