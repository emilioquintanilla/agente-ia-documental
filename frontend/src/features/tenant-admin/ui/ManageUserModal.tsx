import type { ManageTenantUserPayload } from "@/features/tenant-admin/api/tenant-admin.api.ts";
import {
  computeEffectivePermissionLabels,
  TENANT_ROLE_OPTIONS,
} from "@/features/tenant-admin/lib/roleTemplates.ts";
import {
  Check,
  CircleAlert,
  KeyRound,
  Save,
  ShieldCheck,
  Trash2,
  X,
} from "@/shared/components/Icon";
import { ModalDialog } from "@/shared/components/ModalDialog.tsx";
import { toError } from "@/shared/lib/errors.ts";
import type { FormEvent } from "react";
import { useMemo, useState } from "react";

export interface ManagedUserRecord {
  membershipId: string;
  userId: string;
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  displayName: string;
  role: string;
  areaId: string;
  areaName: string;
  isActive: boolean;
  isSuperuser: boolean;
  lastLogin: string | null;
  dateJoined: string | null;
  groupIds: string[];
  groupNames: string[];
}

interface ManageUserModalProps {
  record: ManagedUserRecord | null;
  onClose: () => void;
  areas: { areaId: string; name: string }[];
  groups: { groupId: string; name: string; permissions: string[] }[];
  isSelf: boolean;
  isLastActiveAdmin: boolean;
  actorIsSuperuser: boolean;
  onSaveProfile: (
    membershipId: string,
    payload: ManageTenantUserPayload,
  ) => Promise<void>;
  onResetPassword: (membershipId: string, newPassword: string) => Promise<void>;
  onSafeDelete?: (membershipId: string) => Promise<void>;
}

export function ManageUserModal({
  record,
  onClose,
  areas,
  groups,
  isSelf,
  isLastActiveAdmin,
  actorIsSuperuser,
  onSaveProfile,
  onResetPassword,
  onSafeDelete,
}: ManageUserModalProps) {
  const [firstName, setFirstName] = useState(record?.firstName || "");
  const [lastName, setLastName] = useState(record?.lastName || "");
  const [email, setEmail] = useState(record?.email || "");
  const [role, setRole] = useState(record?.role || "USER");
  const [areaId, setAreaId] = useState(record?.areaId || "");
  const [isActive, setIsActive] = useState(record?.isActive ?? true);
  const [groupIds, setGroupIds] = useState<string[]>(record?.groupIds || []);

  const [savingProfile, setSavingProfile] = useState(false);
  const [profileError, setProfileError] = useState("");

  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [resettingPassword, setResettingPassword] = useState(false);
  const [resetError, setResetError] = useState("");
  const [resetSuccess, setResetSuccess] = useState("");
  const [deletingAccount, setDeletingAccount] = useState(false);
  const [confirmDeleteAccount, setConfirmDeleteAccount] = useState(false);
  const [deleteError, setDeleteError] = useState("");
  const [activeTab, setActiveTab] = useState<"profile" | "security">("profile");

  const effectivePermissions = useMemo(
    () => computeEffectivePermissionLabels(role, groupIds, groups),
    [role, groupIds, groups],
  );

  if (!record) return null;

  const isLockedSuperuser = record.isSuperuser && !actorIsSuperuser;
  const cannotDeactivate = isLockedSuperuser || isSelf || isLastActiveAdmin;
  const cannotChangeRole = isLockedSuperuser || isLastActiveAdmin;
  const canSafeDelete =
    Boolean(onSafeDelete) && !cannotDeactivate && !record.lastLogin;

  function toggleGroup(groupId: string) {
    if (isLockedSuperuser) return;
    setGroupIds((current) =>
      current.includes(groupId)
        ? current.filter((id) => id !== groupId)
        : [...current, groupId],
    );
  }

  async function handleSaveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!record || savingProfile || isLockedSuperuser) return;
    setSavingProfile(true);
    setProfileError("");
    try {
      await onSaveProfile(record.membershipId, {
        firstName: firstName.trim(),
        lastName: lastName.trim(),
        email: email.trim(),
        role,
        areaId: areaId || null,
        isActive,
        groupIds,
      });
      onClose();
    } catch (caught) {
      setProfileError(
        toError(caught).message || "No se pudieron guardar los cambios.",
      );
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleResetPassword(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!record || resettingPassword || isLockedSuperuser) return;
    setResetError("");
    setResetSuccess("");

    if (newPassword.length < 8) {
      setResetError("La contraseña debe tener al menos 8 caracteres.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setResetError("Las contraseñas no coinciden.");
      return;
    }

    setResettingPassword(true);
    try {
      await onResetPassword(record.membershipId, newPassword);
      setNewPassword("");
      setConfirmPassword("");
      setResetSuccess(
        "Contraseña restablecida correctamente. Las sesiones previas del usuario fueron revocadas.",
      );
    } catch (caught) {
      setResetError(
        toError(caught).message || "No se pudo restablecer la contraseña.",
      );
    } finally {
      setResettingPassword(false);
    }
  }

  return (
    <ModalDialog
      className="modal-panel admin-modal-panel admin-modal-panel--lg"
      aria-labelledby="manage-user-modal-title"
      onClose={savingProfile || resettingPassword ? () => {} : onClose}
    >
      <div className="modal-header">
        <div>
          <h2 id="manage-user-modal-title">
            Gestionar usuario · {record.displayName}
          </h2>
          <p className="admin-field-hint">@{record.username}</p>
        </div>
        <button
          type="button"
          className="modal-close"
          aria-label="Cerrar"
          disabled={savingProfile || resettingPassword}
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>
      <div
        className="admin-modal-tabs"
        role="tablist"
        aria-label="Secciones de gestión de usuario"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "profile"}
          className={`admin-modal-tab ${activeTab === "profile" ? "is-active" : ""}`.trim()}
          onClick={() => setActiveTab("profile")}
        >
          Perfil y permisos
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === "security"}
          className={`admin-modal-tab ${activeTab === "security" ? "is-active" : ""}`.trim()}
          onClick={() => setActiveTab("security")}
        >
          Seguridad y acceso
        </button>
      </div>
      <div className="modal-body manage-user-stack">
        {isLockedSuperuser && (
          <div className="admin-alert error" role="alert">
            <CircleAlert size={17} />
            Esta cuenta tiene privilegios globales de superadministrador y solo
            puede editarse por otro superadministrador.
          </div>
        )}

        {activeTab === "profile" && (
          <form className="admin-form" onSubmit={handleSaveProfile}>
            {profileError && (
              <div className="admin-alert error" role="alert">
                <CircleAlert size={17} />
                {profileError}
              </div>
            )}

            <div className="admin-two-cols">
              <label>
                Nombre
                <input
                  value={firstName}
                  onChange={(event) => setFirstName(event.target.value)}
                  maxLength={150}
                  disabled={isLockedSuperuser}
                />
              </label>
              <label>
                Apellido
                <input
                  value={lastName}
                  onChange={(event) => setLastName(event.target.value)}
                  maxLength={150}
                  disabled={isLockedSuperuser}
                />
              </label>
            </div>

            <label>
              Correo electrónico
              <input
                type="email"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                maxLength={254}
                disabled={isLockedSuperuser}
              />
            </label>

            <div className="admin-two-cols">
              <label>
                Rol en la organización
                <select
                  value={role}
                  onChange={(event) => setRole(event.target.value)}
                  disabled={cannotChangeRole}
                >
                  {TENANT_ROLE_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Área
                <select
                  value={areaId}
                  onChange={(event) => setAreaId(event.target.value)}
                  disabled={isLockedSuperuser}
                >
                  <option value="">Sin área</option>
                  {areas.map((area) => (
                    <option key={area.areaId} value={area.areaId}>
                      {area.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {isLastActiveAdmin && (
              <p className="admin-field-hint">
                Es el último administrador activo de la organización; su rol y
                estado están protegidos para evitar bloqueos.
              </p>
            )}

            <div className="admin-modal-section">
              <span className="admin-field-label">Grupos asignados</span>
              {groups.length > 0 ? (
                <div className="permission-picker">
                  {groups.map((group) => {
                    const selected = groupIds.includes(group.groupId);
                    return (
                      <button
                        key={group.groupId}
                        type="button"
                        className={selected ? "active" : ""}
                        aria-pressed={selected}
                        disabled={isLockedSuperuser}
                        onClick={() => toggleGroup(group.groupId)}
                      >
                        {selected && <Check size={13} />}
                        {group.name}
                      </button>
                    );
                  })}
                </div>
              ) : (
                <p className="admin-field-hint">
                  Aún no hay grupos creados en esta organización.
                </p>
              )}
            </div>

            <div className="admin-modal-section">
              <span className="admin-field-label">
                <ShieldCheck size={14} aria-hidden="true" /> Permisos efectivos
                ({effectivePermissions.length})
              </span>
              <div className="admin-effective-perms">
                {effectivePermissions.map((label) => (
                  <span key={label} className="admin-perm-chip">
                    {label}
                  </span>
                ))}
              </div>
            </div>

            <div className="admin-modal-section admin-status-box">
              <div>
                <span className="admin-field-label">Estado de la cuenta</span>
                <p className="admin-field-hint">
                  {isActive
                    ? "La cuenta puede iniciar sesión y acceder a la organización."
                    : "La cuenta está desactivada y no podrá iniciar sesión ni renovar tokens."}
                </p>
              </div>
              <label className="admin-status-toggle">
                <input
                  type="checkbox"
                  checked={isActive}
                  disabled={cannotDeactivate}
                  onChange={(event) => setIsActive(event.target.checked)}
                />
                <span>{isActive ? "Cuenta activa" : "Cuenta inactiva"}</span>
              </label>
            </div>

            <div className="admin-form-actions">
              <button
                type="button"
                className="btn-secondary"
                disabled={savingProfile}
                onClick={onClose}
              >
                Cerrar
              </button>
              <button
                type="submit"
                className="action-button-primary"
                disabled={savingProfile || isLockedSuperuser}
              >
                <Save size={15} />
                {savingProfile ? "Guardando..." : "Guardar cambios"}
              </button>
            </div>
          </form>
        )}

        {activeTab === "security" && (
          <>
            <section
              className="admin-reset-box"
              aria-label="Restablecimiento asistido de contraseña"
            >
              <div className="admin-reset-header">
                <KeyRound size={16} aria-hidden="true" />
                <div>
                  <h3>Restablecer contraseña (asistido)</h3>
                  <p>
                    Acción independiente del perfil. Define una nueva contraseña
                    temporal y revoca las sesiones activas de este usuario.
                  </p>
                </div>
              </div>

              <form className="admin-form" onSubmit={handleResetPassword}>
                {resetError && (
                  <div className="admin-alert error" role="alert">
                    <CircleAlert size={17} />
                    {resetError}
                  </div>
                )}
                {resetSuccess && (
                  <div className="admin-alert success" role="status">
                    <Check size={17} />
                    {resetSuccess}
                  </div>
                )}
                <div className="admin-two-cols">
                  <label>
                    Nueva contraseña
                    <input
                      type="password"
                      value={newPassword}
                      onChange={(event) => setNewPassword(event.target.value)}
                      placeholder="Mínimo 8 caracteres"
                      minLength={8}
                      maxLength={128}
                      autoComplete="new-password"
                      disabled={isLockedSuperuser || resettingPassword}
                      required
                    />
                  </label>
                  <label>
                    Confirmar nueva contraseña
                    <input
                      type="password"
                      value={confirmPassword}
                      onChange={(event) =>
                        setConfirmPassword(event.target.value)
                      }
                      placeholder="Repite la contraseña"
                      minLength={8}
                      maxLength={128}
                      autoComplete="new-password"
                      disabled={isLockedSuperuser || resettingPassword}
                      required
                    />
                  </label>
                </div>
                <div className="admin-form-actions">
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={resettingPassword || deletingAccount}
                    onClick={onClose}
                  >
                    Cerrar
                  </button>
                  <button
                    type="submit"
                    className="btn-secondary"
                    disabled={isLockedSuperuser || resettingPassword}
                  >
                    <KeyRound size={15} />
                    {resettingPassword
                      ? "Restableciendo..."
                      : "Restablecer contraseña"}
                  </button>
                </div>
              </form>
            </section>

            {canSafeDelete && (
              <section
                className="admin-reset-box"
                aria-label="Eliminar cuenta de prueba"
                style={{ marginTop: 12 }}
              >
                <div className="admin-reset-header">
                  <Trash2 size={16} aria-hidden="true" />
                  <div>
                    <h3>Eliminar cuenta de prueba</h3>
                    <p>
                      Esta cuenta nunca ha iniciado sesión. Puedes eliminarla de
                      forma definitiva si fue creada solo para pruebas. Las
                      cuentas con actividad histórica solo pueden desactivarse.
                    </p>
                  </div>
                </div>
                {deleteError && (
                  <div className="admin-alert error" role="alert">
                    <CircleAlert size={17} />
                    {deleteError}
                  </div>
                )}
                {!confirmDeleteAccount ? (
                  <div className="admin-form-actions">
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={deletingAccount}
                      onClick={() => setConfirmDeleteAccount(true)}
                    >
                      <Trash2 size={15} />
                      Eliminar cuenta de prueba
                    </button>
                  </div>
                ) : (
                  <div className="admin-form-actions">
                    <button
                      type="button"
                      className="btn-secondary"
                      disabled={deletingAccount}
                      onClick={() => setConfirmDeleteAccount(false)}
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      className="action-button-primary"
                      disabled={deletingAccount}
                      onClick={async () => {
                        if (!onSafeDelete || !record) return;
                        setDeletingAccount(true);
                        setDeleteError("");
                        try {
                          await onSafeDelete(record.membershipId);
                          onClose();
                        } catch (caught) {
                          setDeleteError(
                            toError(caught).message ||
                              "No se pudo eliminar la cuenta.",
                          );
                        } finally {
                          setDeletingAccount(false);
                        }
                      }}
                    >
                      <Trash2 size={15} />
                      {deletingAccount
                        ? "Eliminando..."
                        : "Confirmar eliminación"}
                    </button>
                  </div>
                )}
              </section>
            )}
          </>
        )}
      </div>
    </ModalDialog>
  );
}
