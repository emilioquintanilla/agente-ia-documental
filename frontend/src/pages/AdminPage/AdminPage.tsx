import { useAuthContext } from "@/app/providers/AuthProvider.tsx";
import { appRoutes } from "@/app/router/routes.ts";
import type { PageProps } from "@/app/router/useAppRouter.ts";
import { isTenantAdmin } from "@/entities/auth/model/auth.user";
import { listUsers } from "@/features/auth/api/user-management.api";
import {
  createTenant,
  createTenantArea,
  createTenantGroup,
  deleteTenant,
  deleteTenantArea,
  deleteTenantGroup,
  getSmtpStatus,
  listTenantAreas,
  listTenantGroups,
  listTenantMemberships,
  listTenants,
  listTenantUserGroups,
  manageTenantUser,
  provisionTenantUser,
  resetTenantUserPassword,
  safeDeleteTenantUser,
  sendTestSmtpEmail,
  TENANT_PERMISSION_OPTIONS,
  updateTenant,
  updateTenantArea,
  updateTenantGroup,
  type ManageTenantUserPayload,
  type SmtpStatusInfo,
} from "@/features/tenant-admin/api/tenant-admin.api";
import {
  filterTemplatePermissions,
  PERMISSION_CATEGORIES,
  PERMISSION_LABELS,
  ROLE_TEMPLATES,
} from "@/features/tenant-admin/lib/roleTemplates.ts";
import { AdminPanel } from "@/features/tenant-admin/ui/AdminPanel.tsx";
import {
  CreateUserModal,
  type CreateUserFormValues,
} from "@/features/tenant-admin/ui/CreateUserModal.tsx";
import {
  ManageUserModal,
  type ManagedUserRecord,
} from "@/features/tenant-admin/ui/ManageUserModal.tsx";
import { UserDirectoryPanel } from "@/features/tenant-admin/ui/UserDirectoryPanel.tsx";
import {
  Building2,
  Check,
  CircleAlert,
  FolderTree,
  Hash,
  KeyRound,
  Loader2,
  Mail,
  Pencil,
  Save,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "@/shared/components/Icon";
import { toError } from "@/shared/lib/errors.ts";
import { SettingsCenterLayout } from "@/widgets/SettingsCenterLayout/SettingsCenterLayout.tsx";
import type { FormEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./AdminPage.css";

export function AdminPage({
  onNavigate,
  initialSection = "organization",
}: PageProps & { initialSection?: "organization" | "users" }) {
  const { authClient, currentUser } = useAuthContext();
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [tenants, setTenants] = useState<
    Awaited<ReturnType<typeof listTenants>>
  >([]);
  const [users, setUsers] = useState<Awaited<ReturnType<typeof listUsers>>>([]);
  const [areas, setAreas] = useState<
    Awaited<ReturnType<typeof listTenantAreas>>
  >([]);
  const [memberships, setMemberships] = useState<
    Awaited<ReturnType<typeof listTenantMemberships>>
  >([]);
  const [tenantGroups, setTenantGroups] = useState<
    Awaited<ReturnType<typeof listTenantGroups>>
  >([]);
  const [tenantUserGroups, setTenantUserGroups] = useState<
    Awaited<ReturnType<typeof listTenantUserGroups>>
  >([]);
  const fallbackTenant = useMemo(
    () =>
      currentUser?.activeTenant
        ? {
            tenantId: currentUser.activeTenantId || "",
            name:
              currentUser.activeTenant.tenant_name ||
              currentUser.activeTenant.name ||
              "Mi organización",
            taxId: "",
            status: "ACTIVE",
          }
        : null,
    [currentUser?.activeTenant, currentUser?.activeTenantId],
  );
  const [selectedTenantId, setSelectedTenantId] = useState(
    currentUser?.activeTenantId || "",
  );
  const context = useRef({ client: authClient, tenant: selectedTenantId });
  context.current = { client: authClient, tenant: selectedTenantId };
  const loads = useRef(0);
  const saveLane = useRef<object | null>(null);
  const mounted = useRef(false);
  const invalidateLoads = useCallback(() => {
    loads.current++;
  }, []);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      invalidateLoads();
    };
  }, [invalidateLoads]);
  const [tenantForm, setTenantForm] = useState({
    tenantId: "",
    name: "",
    taxId: "",
  });
  const [areaForm, setAreaForm] = useState({
    areaId: "",
    name: "",
    parentAreaId: "",
  });
  const [smtpStatus, setSmtpStatus] = useState<SmtpStatusInfo | null>(null);
  const [sendingSmtpTest, setSendingSmtpTest] = useState(false);
  const [createModalOpen, setCreateModalOpen] = useState(false);
  const [managingRecord, setManagingRecord] =
    useState<ManagedUserRecord | null>(null);
  const [groupForm, setGroupForm] = useState({
    groupId: "",
    name: "Usuarios",
    description: "",
    permissions: ["view_documents", "download_documents"],
  });
  useEffect(() => {
    setAreaForm({ areaId: "", name: "", parentAreaId: "" });
    setCreateModalOpen(false);
    setManagingRecord(null);
    setGroupForm({
      groupId: "",
      name: "Usuarios",
      description: "",
      permissions: ["view_documents", "download_documents"],
    });
    setError("");
    setSuccess("");
  }, [authClient, selectedTenantId]);

  const availableTenants = tenants.length
    ? tenants
    : fallbackTenant
      ? [fallbackTenant]
      : [];
  const selectedTenant =
    availableTenants.find((tenant) => tenant.tenantId === selectedTenantId) ||
    availableTenants[0];
  const tenantAreas = useMemo(
    () => areas.filter((area) => area.tenantId === selectedTenant?.tenantId),
    [areas, selectedTenant?.tenantId],
  );
  const tenantMemberships = useMemo(
    () =>
      memberships.filter(
        (membership) => membership.tenantId === selectedTenant?.tenantId,
      ),
    [memberships, selectedTenant?.tenantId],
  );
  const tenantScopedGroups = useMemo(
    () =>
      tenantGroups.filter(
        (group) => group.tenantId === selectedTenant?.tenantId,
      ),
    [tenantGroups, selectedTenant?.tenantId],
  );
  const isGlobalAdmin = Boolean(currentUser?.isSuperuser);
  const canManage = isTenantAdmin(currentUser);

  const usersById = useMemo(
    () => new Map(users.map((user) => [String(user.id), user])),
    [users],
  );

  const areasById = useMemo(
    () => new Map(tenantAreas.map((area) => [area.areaId, area.name])),
    [tenantAreas],
  );

  const managedRecords = useMemo<ManagedUserRecord[]>(() => {
    const groupsByUser = new Map<string, { ids: string[]; names: string[] }>();
    for (const row of tenantUserGroups) {
      if (row.tenantId !== selectedTenant?.tenantId) continue;
      const entry = groupsByUser.get(row.userId) || { ids: [], names: [] };
      if (!entry.ids.includes(row.groupId)) {
        entry.ids.push(row.groupId);
        entry.names.push(row.groupName || row.groupId);
      }
      groupsByUser.set(row.userId, entry);
    }

    return tenantMemberships.map((membership) => {
      const user = usersById.get(membership.userId);
      const firstName = user?.firstName || "";
      const lastName = user?.lastName || "";
      const username = user?.username || `usuario-${membership.userId}`;
      const displayName = `${firstName} ${lastName}`.trim() || username;
      const userGroups = groupsByUser.get(membership.userId) || {
        ids: [],
        names: [],
      };
      const isAccountActive =
        membership.status === "ACTIVE" && (user ? user.isActive : true);
      return {
        membershipId: membership.membershipId,
        userId: membership.userId,
        username,
        email: user?.email || "",
        firstName,
        lastName,
        displayName,
        role: membership.role,
        areaId: membership.areaId || "",
        areaName:
          membership.areaName ||
          (membership.areaId ? areasById.get(membership.areaId) || "" : ""),
        isActive: isAccountActive,
        isSuperuser: Boolean(user?.isSuperuser),
        lastLogin: user?.lastLogin || null,
        dateJoined: user?.dateJoined || null,
        groupIds: userGroups.ids,
        groupNames: userGroups.names,
      };
    });
  }, [
    tenantMemberships,
    usersById,
    areasById,
    tenantUserGroups,
    selectedTenant?.tenantId,
  ]);

  const activeTenantAdminCount = useMemo(
    () =>
      managedRecords.filter(
        (record) => record.role === "TENANT_ADMIN" && record.isActive,
      ).length,
    [managedRecords],
  );

  const allowedPermissionsSet = useMemo(
    () => new Set<string>(TENANT_PERMISSION_OPTIONS),
    [],
  );

  const loadData = useCallback(async () => {
    const request = ++loads.current;
    const current = () => mounted.current && request === loads.current;
    if (!canManage) return;
    setIsLoading(true);
    setError("");
    try {
      const [
        loadedUsers,
        loadedAreas,
        loadedMemberships,
        loadedGroups,
        loadedUserGroups,
      ] = await Promise.all([
        listUsers(authClient),
        listTenantAreas(authClient),
        listTenantMemberships(authClient),
        listTenantGroups(authClient),
        listTenantUserGroups(authClient),
      ]);
      if (isGlobalAdmin) {
        const loadedTenants = await listTenants(authClient);
        if (!current()) return;
        setTenants(loadedTenants);
        if (!selectedTenantId && loadedTenants[0])
          setSelectedTenantId(loadedTenants[0].tenantId);
      } else if (!selectedTenantId && fallbackTenant) {
        setSelectedTenantId(fallbackTenant.tenantId);
      }
      getSmtpStatus(authClient)
        .then((status) => {
          if (current()) setSmtpStatus(status);
        })
        .catch(() => {});
      if (!current()) return;
      setUsers(loadedUsers);
      setAreas(loadedAreas);
      setMemberships(loadedMemberships);
      setTenantGroups(loadedGroups);
      setTenantUserGroups(loadedUserGroups);
    } catch (caughtError) {
      const requestError = toError(caughtError);
      if (current() && requestError.name !== "AbortError")
        setError(
          requestError.message || "No se pudo cargar la administración.",
        );
    } finally {
      if (current()) setIsLoading(false);
    }
  }, [authClient, canManage, fallbackTenant, isGlobalAdmin, selectedTenantId]);

  useEffect(() => {
    loadData();
    return invalidateLoads;
  }, [loadData, invalidateLoads]);

  async function runSave(
    action: (assertCurrent: () => void) => Promise<void>,
    message: string,
  ) {
    if (saveLane.current) return;
    const expected = context.current;
    const operation = {};
    saveLane.current = operation;
    const isCurrent = () =>
      mounted.current &&
      context.current.client === expected.client &&
      context.current.tenant === expected.tenant;
    const assertCurrent = () => {
      if (!isCurrent()) {
        throw new DOMException("El contexto cambió.", "AbortError");
      }
    };
    setIsSaving(true);
    setError("");
    setSuccess("");
    try {
      await action(assertCurrent);
      assertCurrent();
      setSuccess(message);
      await loadData();
    } catch (caughtError) {
      const requestError = toError(caughtError);
      if (isCurrent() && requestError.name !== "AbortError")
        setError(requestError.message || "No se pudo guardar el cambio.");
    } finally {
      if (saveLane.current === operation) {
        saveLane.current = null;
        if (mounted.current) setIsSaving(false);
      }
    }
  }

  async function handleSaveTenant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const editing = Boolean(tenantForm.tenantId);
    await runSave(
      async (assertCurrent) => {
        if (tenantForm.tenantId) {
          await updateTenant(authClient, tenantForm.tenantId, {
            name: tenantForm.name,
            taxId: tenantForm.taxId,
          });
        } else {
          const tenant = await createTenant(authClient, tenantForm);
          assertCurrent();
          setSelectedTenantId(tenant.tenantId);
        }
        assertCurrent();
        setTenantForm({ tenantId: "", name: "", taxId: "" });
      },
      editing
        ? "Organización actualizada correctamente."
        : "Organización creada correctamente.",
    );
  }

  async function handleToggleTenantStatus(tenant: {
    tenantId: string;
    status: string;
  }) {
    const nextStatus = tenant.status === "ACTIVE" ? "INACTIVE" : "ACTIVE";
    await runSave(
      async () => {
        await updateTenant(authClient, tenant.tenantId, { status: nextStatus });
      },
      nextStatus === "ACTIVE"
        ? "Organización reactivada."
        : "Organización inhabilitada.",
    );
  }

  async function handleDeleteTenant(tenant: {
    tenantId: string;
    name: string;
  }) {
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `¿Eliminar la organización "${tenant.name}"? Solo se permite si está vacía y no tiene usuarios ni historial.`,
      )
    ) {
      return;
    }
    await runSave(async () => {
      await deleteTenant(authClient, tenant.tenantId);
    }, "Organización eliminada correctamente.");
  }

  async function handleSaveArea(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const editing = Boolean(areaForm.areaId);
    await runSave(
      async (assertCurrent) => {
        if (areaForm.areaId) {
          await updateTenantArea(authClient, areaForm.areaId, {
            name: areaForm.name,
            parentAreaId: areaForm.parentAreaId || null,
          });
        } else {
          await createTenantArea(authClient, {
            tenantId: selectedTenant.tenantId,
            name: areaForm.name,
            parentAreaId: areaForm.parentAreaId,
          });
        }
        assertCurrent();
        setAreaForm({ areaId: "", name: "", parentAreaId: "" });
      },
      editing
        ? "Área actualizada correctamente."
        : "Área creada correctamente.",
    );
  }

  async function handleToggleAreaStatus(area: {
    areaId: string;
    isActive: boolean;
  }) {
    const nextActive = !area.isActive;
    await runSave(
      async () => {
        await updateTenantArea(authClient, area.areaId, {
          isActive: nextActive,
        });
      },
      nextActive ? "Área reactivada." : "Área inhabilitada.",
    );
  }

  async function handleDeleteArea(area: { areaId: string; name: string }) {
    if (
      typeof window !== "undefined" &&
      !window.confirm(
        `¿Eliminar el área "${area.name}"? Solo se permite si no tiene subáreas ni usuarios asignados.`,
      )
    ) {
      return;
    }
    await runSave(async () => {
      await deleteTenantArea(authClient, area.areaId);
    }, "Área eliminada correctamente.");
  }

  async function handleCreateUser(values: CreateUserFormValues) {
    if (!selectedTenant) return;
    await provisionTenantUser(authClient, {
      ...values,
      tenantId: selectedTenant.tenantId,
    });
    setSuccess("Usuario creado y asignado a la organización.");
    await loadData();
  }

  async function handleManageUser(
    membershipId: string,
    payload: ManageTenantUserPayload,
  ) {
    await manageTenantUser(authClient, membershipId, payload);
    setSuccess("Cambios del usuario guardados correctamente.");
    await loadData();
  }

  async function handleResetUserPassword(
    membershipId: string,
    newPassword: string,
  ) {
    await resetTenantUserPassword(authClient, membershipId, newPassword);
    setSuccess("Contraseña del usuario restablecida correctamente.");
  }

  async function handleSafeDeleteUser(membershipId: string) {
    await safeDeleteTenantUser(authClient, membershipId);
    setSuccess("Cuenta de prueba eliminada correctamente.");
    await loadData();
  }

  async function handleSaveGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await runSave(async (assertCurrent) => {
      if (groupForm.groupId) {
        await updateTenantGroup(authClient, groupForm.groupId, groupForm);
      } else {
        await createTenantGroup(authClient, {
          ...groupForm,
          tenantId: selectedTenant.tenantId,
        });
      }
      assertCurrent();
      setGroupForm({
        groupId: "",
        name: "Usuarios",
        description: "",
        permissions: ["view_documents", "download_documents"],
      });
    }, "Grupo y permisos guardados.");
  }

  async function handleToggleGroupStatus(group: {
    groupId: string;
    isActive: boolean;
  }) {
    const nextActive = !group.isActive;
    await runSave(
      async () => {
        await updateTenantGroup(authClient, group.groupId, {
          isActive: nextActive,
        });
      },
      nextActive
        ? "Grupo reactivado. Sus permisos vuelven a aplicarse."
        : "Grupo inhabilitado. Sus miembros se conservan sin permisos de este grupo.",
    );
  }

  async function handleDeleteGroup(group: {
    groupId: string;
    name: string;
    memberCount: number;
  }) {
    const warning =
      group.memberCount > 0
        ? `¿Eliminar el grupo "${group.name}"? ${group.memberCount} usuario(s) perderán los permisos asignados por este grupo.`
        : `¿Eliminar el grupo "${group.name}"?`;
    if (typeof window !== "undefined" && !window.confirm(warning)) {
      return;
    }
    await runSave(async () => {
      await deleteTenantGroup(authClient, group.groupId);
    }, "Grupo eliminado correctamente.");
  }

  async function handleSendTestSmtp() {
    setSendingSmtpTest(true);
    setError("");
    setSuccess("");
    try {
      const result = await sendTestSmtpEmail(authClient);
      setSuccess(result.detail || "Correo de prueba enviado correctamente.");
    } catch (caught) {
      setError(
        toError(caught).message || "No se pudo enviar el correo de prueba.",
      );
    } finally {
      setSendingSmtpTest(false);
    }
  }

  function togglePermission(permission: string) {
    setGroupForm((current) => {
      const enabled = current.permissions.includes(permission);
      return {
        ...current,
        permissions: enabled
          ? current.permissions.filter((item) => item !== permission)
          : [...current.permissions, permission],
      };
    });
  }

  if (!canManage) {
    return null;
  }

  const isUsersSection = initialSection === "users";

  return (
    <SettingsCenterLayout
      activeSection={isUsersSection ? "users" : "organization"}
      title={
        isUsersSection ? "Usuarios, grupos y roles" : "Organización y áreas"
      }
      subtitle={
        isUsersSection
          ? "Crea usuarios, define grupos con plantillas de roles y asigna permisos por categoría."
          : "Gestiona las organizaciones activas y la estructura interna de áreas del espacio."
      }
      onNavigate={onNavigate}
    >
      <section className="admin-content">
        {error && (
          <div className="admin-alert error" role="alert">
            <CircleAlert size={17} />
            {error}
          </div>
        )}
        {success && (
          <div className="admin-alert success" role="status">
            <Check size={17} />
            {success}
          </div>
        )}

        {isLoading ? (
          <div className="admin-loading">
            <Loader2 className="animate-spin" size={28} />
            Cargando administración...
          </div>
        ) : (
          <>
            <div className="admin-tenant-bar">
              <label>
                Empresa activa
                <select
                  disabled={isSaving}
                  value={selectedTenant?.tenantId || ""}
                  onChange={(event) => setSelectedTenantId(event.target.value)}
                >
                  {availableTenants.map((tenant) => (
                    <option key={tenant.tenantId} value={tenant.tenantId}>
                      {tenant.name}
                    </option>
                  ))}
                </select>
              </label>
              <div className="admin-tenant-meta">
                <strong>{selectedTenant?.name || "Sin organización"}</strong>
                <span>
                  {selectedTenant
                    ? "taxId" in selectedTenant && selectedTenant.taxId
                      ? `Identificador fiscal: ${selectedTenant.taxId}`
                      : "Organización activa"
                    : "Crea o selecciona una organización"}
                </span>
              </div>
            </div>

            {!isUsersSection ? (
              <div className="admin-grid">
                {isGlobalAdmin && (
                  <AdminPanel
                    icon={Building2}
                    title={
                      tenantForm.tenantId
                        ? "Editar organización"
                        : "Organizaciones"
                    }
                    subtitle="Crea, edita, inhabilita o elimina organizaciones vacías de la plataforma."
                    featured
                  >
                    <form className="admin-form" onSubmit={handleSaveTenant}>
                      <label>
                        Nombre de la organización
                        <div className="admin-input-with-icon">
                          <Building2 size={16} />
                          <input
                            value={tenantForm.name}
                            onChange={(event) =>
                              setTenantForm({
                                ...tenantForm,
                                name: event.target.value,
                              })
                            }
                            placeholder="Ej: Equipo Documental"
                            required
                          />
                        </div>
                      </label>
                      <label>
                        Identificador fiscal
                        <div className="admin-input-with-icon">
                          <Hash size={16} />
                          <input
                            value={tenantForm.taxId}
                            onChange={(event) =>
                              setTenantForm({
                                ...tenantForm,
                                taxId: event.target.value,
                              })
                            }
                            placeholder="Identificador fiscal u organizacional"
                          />
                        </div>
                      </label>
                      <div className="admin-form-actions">
                        {tenantForm.tenantId && (
                          <button
                            className="btn-secondary"
                            type="button"
                            disabled={isSaving}
                            onClick={() =>
                              setTenantForm({
                                tenantId: "",
                                name: "",
                                taxId: "",
                              })
                            }
                          >
                            Cancelar edición
                          </button>
                        )}
                        <button
                          className="action-button-primary"
                          type="submit"
                          disabled={isSaving}
                        >
                          <Save size={15} />{" "}
                          {tenantForm.tenantId
                            ? "Guardar cambios"
                            : "Crear organización"}
                        </button>
                      </div>
                    </form>
                    <div
                      className="ui-table-scroll"
                      style={{ marginTop: 14 }}
                      aria-label="Directorio de organizaciones"
                    >
                      <table className="ui-data-table">
                        <thead>
                          <tr>
                            <th>Organización</th>
                            <th>Estado</th>
                            <th>Acciones</th>
                          </tr>
                        </thead>
                        <tbody>
                          {availableTenants.map((tenant) => {
                            const isActiveOrg = tenant.status === "ACTIVE";
                            const taxIdValue = tenant.taxId || "";
                            return (
                              <tr key={tenant.tenantId}>
                                <td>
                                  <strong>{tenant.name}</strong>
                                  {taxIdValue && (
                                    <div className="admin-field-hint">
                                      {taxIdValue}
                                    </div>
                                  )}
                                </td>
                                <td>
                                  <span
                                    className={`status-pill ${isActiveOrg ? "is-active" : "is-inactive"}`}
                                  >
                                    {isActiveOrg ? "Activa" : "Inhabilitada"}
                                  </span>
                                </td>
                                <td>
                                  <div
                                    className="ui-toolbar-row"
                                    style={{ gap: 6 }}
                                  >
                                    <button
                                      type="button"
                                      className="settings-copy-btn"
                                      disabled={isSaving}
                                      onClick={() =>
                                        setTenantForm({
                                          tenantId: tenant.tenantId,
                                          name: tenant.name,
                                          taxId: taxIdValue || "",
                                        })
                                      }
                                      aria-label={`Editar ${tenant.name}`}
                                    >
                                      <Pencil size={13} aria-hidden="true" />
                                      Editar
                                    </button>
                                    <button
                                      type="button"
                                      className="settings-copy-btn"
                                      disabled={isSaving}
                                      onClick={() =>
                                        void handleToggleTenantStatus(tenant)
                                      }
                                    >
                                      {isActiveOrg
                                        ? "Inhabilitar"
                                        : "Reactivar"}
                                    </button>
                                    <button
                                      type="button"
                                      className="settings-copy-btn"
                                      disabled={isSaving}
                                      onClick={() =>
                                        void handleDeleteTenant(tenant)
                                      }
                                      aria-label={`Eliminar ${tenant.name}`}
                                    >
                                      <Trash2 size={13} aria-hidden="true" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </AdminPanel>
                )}

                <AdminPanel
                  icon={FolderTree}
                  title={areaForm.areaId ? "Editar área" : "Áreas"}
                  subtitle="Estructura interna de departamentos, subáreas y estado operativo."
                >
                  <form className="admin-form" onSubmit={handleSaveArea}>
                    <label>
                      Nombre del área
                      <input
                        value={areaForm.name}
                        onChange={(event) =>
                          setAreaForm({
                            ...areaForm,
                            name: event.target.value,
                          })
                        }
                        placeholder="Ej: Operaciones"
                        required
                      />
                    </label>
                    <label>
                      Área padre
                      <select
                        value={areaForm.parentAreaId}
                        onChange={(event) =>
                          setAreaForm({
                            ...areaForm,
                            parentAreaId: event.target.value,
                          })
                        }
                      >
                        <option value="">Sin área padre</option>
                        {tenantAreas
                          .filter((area) => area.areaId !== areaForm.areaId)
                          .map((area) => (
                            <option key={area.areaId} value={area.areaId}>
                              {area.name}
                            </option>
                          ))}
                      </select>
                    </label>
                    <div className="admin-form-actions">
                      {areaForm.areaId && (
                        <button
                          className="btn-secondary"
                          type="button"
                          disabled={isSaving}
                          onClick={() =>
                            setAreaForm({
                              areaId: "",
                              name: "",
                              parentAreaId: "",
                            })
                          }
                        >
                          Cancelar edición
                        </button>
                      )}
                      <button
                        className="action-button-primary"
                        type="submit"
                        disabled={isSaving || !selectedTenant}
                      >
                        <Save size={15} />{" "}
                        {areaForm.areaId ? "Guardar área" : "Crear área"}
                      </button>
                    </div>
                  </form>
                  {tenantAreas.length === 0 ? (
                    <p className="admin-field-hint" style={{ marginTop: 12 }}>
                      Sin áreas creadas.
                    </p>
                  ) : (
                    <div
                      className="ui-table-scroll"
                      style={{ marginTop: 14 }}
                      aria-label="Directorio de áreas"
                    >
                      <table className="ui-data-table">
                        <thead>
                          <tr>
                            <th>Área</th>
                            <th>Dependencia</th>
                            <th>Estado</th>
                            <th>Acciones</th>
                          </tr>
                        </thead>
                        <tbody>
                          {tenantAreas.map((area) => {
                            const parentName = area.parentAreaId
                              ? areasById.get(area.parentAreaId) || "Subárea"
                              : "Área raíz";
                            const usersInArea = tenantMemberships.filter(
                              (m) => m.areaId === area.areaId,
                            ).length;
                            return (
                              <tr key={area.areaId}>
                                <td>
                                  <strong>{area.name}</strong>
                                  <div className="admin-field-hint">
                                    {usersInArea}{" "}
                                    {usersInArea === 1 ? "usuario" : "usuarios"}
                                  </div>
                                </td>
                                <td>{parentName}</td>
                                <td>
                                  <span
                                    className={`status-pill ${area.isActive ? "is-active" : "is-inactive"}`}
                                  >
                                    {area.isActive ? "Activa" : "Inactiva"}
                                  </span>
                                </td>
                                <td>
                                  <div
                                    className="ui-toolbar-row"
                                    style={{ gap: 6 }}
                                  >
                                    <button
                                      type="button"
                                      className="settings-copy-btn"
                                      disabled={isSaving}
                                      onClick={() =>
                                        setAreaForm({
                                          areaId: area.areaId,
                                          name: area.name,
                                          parentAreaId: area.parentAreaId,
                                        })
                                      }
                                      aria-label={`Editar área ${area.name}`}
                                    >
                                      <Pencil size={13} aria-hidden="true" />
                                      Editar
                                    </button>
                                    <button
                                      type="button"
                                      className="settings-copy-btn"
                                      disabled={isSaving}
                                      onClick={() =>
                                        void handleToggleAreaStatus(area)
                                      }
                                    >
                                      {area.isActive
                                        ? "Inhabilitar"
                                        : "Reactivar"}
                                    </button>
                                    <button
                                      type="button"
                                      className="settings-copy-btn"
                                      disabled={isSaving}
                                      onClick={() =>
                                        void handleDeleteArea(area)
                                      }
                                      aria-label={`Eliminar área ${area.name}`}
                                    >
                                      <Trash2 size={13} aria-hidden="true" />
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  )}
                </AdminPanel>

                <AdminPanel
                  icon={Mail}
                  title="Correo saliente (SMTP)"
                  subtitle="Estado del servidor de correo para recuperación de contraseña y avisos."
                >
                  <div className="settings-kv-list">
                    <div className="settings-kv-item">
                      <span>Estado</span>
                      <strong>
                        {smtpStatus?.configured
                          ? "Activo y configurado"
                          : "Pendiente de configuración"}
                      </strong>
                    </div>
                    {smtpStatus?.configured && (
                      <>
                        <div className="settings-kv-item">
                          <span>Servidor</span>
                          <strong>
                            {smtpStatus.host}:{smtpStatus.port}
                          </strong>
                        </div>
                        <div className="settings-kv-item">
                          <span>Remitente</span>
                          <strong>{smtpStatus.from_email}</strong>
                        </div>
                      </>
                    )}
                  </div>
                  {smtpStatus?.configured ? (
                    <div
                      className="admin-form-actions"
                      style={{ marginTop: 12 }}
                    >
                      <button
                        type="button"
                        className="btn-secondary"
                        disabled={sendingSmtpTest}
                        onClick={() => void handleSendTestSmtp()}
                      >
                        <Mail size={15} aria-hidden="true" />
                        {sendingSmtpTest
                          ? "Enviando prueba..."
                          : "Enviar correo de prueba"}
                      </button>
                    </div>
                  ) : (
                    <p className="admin-field-hint" style={{ marginTop: 10 }}>
                      Configura las variables de correo saliente en el servidor
                      para habilitar la recuperación de contraseña por correo.
                    </p>
                  )}
                </AdminPanel>
              </div>
            ) : (
              <div className="admin-users-stack">
                <UserDirectoryPanel
                  records={managedRecords}
                  areas={tenantAreas}
                  groups={tenantScopedGroups}
                  disabled={isSaving || !selectedTenant}
                  onCreateClick={() => setCreateModalOpen(true)}
                  onManageClick={(record) => setManagingRecord(record)}
                  onViewAuditClick={(record) =>
                    onNavigate(
                      `${appRoutes.auditLogs}?user=${encodeURIComponent(record.userId)}&label=${encodeURIComponent(record.displayName)}`,
                    )
                  }
                />

                <AdminPanel
                  icon={ShieldCheck}
                  title="Grupos, plantillas de roles y permisos"
                  subtitle="Administra el directorio de grupos, inhabilita temporalmente o ajusta permisos individuales por categoría."
                >
                  {tenantScopedGroups.length > 0 && (
                    <div
                      className="ui-table-scroll"
                      style={{ marginBottom: 16 }}
                      aria-label="Directorio de grupos"
                    >
                      <table className="ui-data-table">
                        <thead>
                          <tr>
                            <th>Grupo</th>
                            <th>Miembros</th>
                            <th>Permisos</th>
                            <th>Estado</th>
                            <th>Acciones</th>
                          </tr>
                        </thead>
                        <tbody>
                          {tenantScopedGroups.map((group) => (
                            <tr key={group.groupId}>
                              <td>
                                <strong>{group.name}</strong>
                                {group.description && (
                                  <div className="admin-field-hint">
                                    {group.description}
                                  </div>
                                )}
                              </td>
                              <td>{group.memberCount}</td>
                              <td>{group.permissions.length} permisos</td>
                              <td>
                                <span
                                  className={`status-pill ${group.isActive ? "is-active" : "is-inactive"}`}
                                >
                                  {group.isActive ? "Activo" : "Inactivo"}
                                </span>
                              </td>
                              <td>
                                <div
                                  className="ui-toolbar-row"
                                  style={{ gap: 6 }}
                                >
                                  <button
                                    type="button"
                                    className="settings-copy-btn"
                                    disabled={isSaving}
                                    onClick={() =>
                                      setGroupForm({
                                        groupId: group.groupId,
                                        name: group.name,
                                        description: group.description,
                                        permissions: group.permissions,
                                      })
                                    }
                                    aria-label={`Editar grupo ${group.name}`}
                                  >
                                    <Pencil size={13} aria-hidden="true" />
                                    Editar
                                  </button>
                                  <button
                                    type="button"
                                    className="settings-copy-btn"
                                    disabled={isSaving}
                                    onClick={() =>
                                      void handleToggleGroupStatus(group)
                                    }
                                  >
                                    {group.isActive
                                      ? "Inhabilitar"
                                      : "Reactivar"}
                                  </button>
                                  {!group.isSystem && (
                                    <button
                                      type="button"
                                      className="settings-copy-btn"
                                      disabled={isSaving}
                                      onClick={() =>
                                        void handleDeleteGroup(group)
                                      }
                                      aria-label={`Eliminar grupo ${group.name}`}
                                    >
                                      <Trash2 size={13} aria-hidden="true" />
                                    </button>
                                  )}
                                </div>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  <form className="admin-form" onSubmit={handleSaveGroup}>
                    <label>
                      Grupo existente o nuevo
                      <select
                        value={groupForm.groupId}
                        onChange={(event) => {
                          const group = tenantScopedGroups.find(
                            (item) => item.groupId === event.target.value,
                          );
                          setGroupForm(
                            group
                              ? {
                                  groupId: group.groupId,
                                  name: group.name,
                                  description: group.description,
                                  permissions: group.permissions,
                                }
                              : {
                                  groupId: "",
                                  name: "",
                                  description: "",
                                  permissions: [],
                                },
                          );
                        }}
                      >
                        <option value="">Nuevo grupo</option>
                        {tenantScopedGroups.map((group) => (
                          <option key={group.groupId} value={group.groupId}>
                            {group.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Nombre del grupo
                      <input
                        value={groupForm.name}
                        onChange={(event) =>
                          setGroupForm({
                            ...groupForm,
                            name: event.target.value,
                          })
                        }
                        placeholder="Ej: Equipo Editor"
                        required
                      />
                    </label>
                    <label>
                      Descripción
                      <input
                        value={groupForm.description}
                        onChange={(event) =>
                          setGroupForm({
                            ...groupForm,
                            description: event.target.value,
                          })
                        }
                        placeholder="Alcance operativo del grupo"
                      />
                    </label>

                    <div
                      className="role-templates-bar"
                      aria-label="Plantillas rápidas de roles"
                    >
                      <span
                        style={{
                          fontSize: "0.78rem",
                          fontWeight: 700,
                          color: "var(--foreground-muted)",
                          display: "inline-flex",
                          alignItems: "center",
                          gap: 6,
                        }}
                      >
                        <Sparkles size={13} aria-hidden="true" />
                        Plantillas rápidas de rol:
                      </span>
                      <div className="settings-pill-list">
                        {ROLE_TEMPLATES.map((preset) => (
                          <button
                            key={preset.id}
                            type="button"
                            className="settings-copy-btn"
                            title={preset.description}
                            onClick={() =>
                              setGroupForm((current) => ({
                                ...current,
                                name: current.groupId
                                  ? current.name
                                  : preset.label,
                                description:
                                  current.description || preset.description,
                                permissions: filterTemplatePermissions(
                                  preset,
                                  TENANT_PERMISSION_OPTIONS,
                                ),
                              }))
                            }
                          >
                            {preset.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div
                      className="permission-categories-stack"
                      aria-label="Permisos del grupo por categoría"
                    >
                      {PERMISSION_CATEGORIES.map((category) => {
                        const availableInCategory = category.permissions.filter(
                          (perm) => allowedPermissionsSet.has(perm),
                        );
                        if (availableInCategory.length === 0) return null;
                        return (
                          <div
                            key={category.id}
                            className="permission-category-group"
                          >
                            <div className="permission-category-title">
                              {category.label}
                            </div>
                            <div className="permission-picker">
                              {availableInCategory.map((permission) => (
                                <button
                                  key={permission}
                                  className={
                                    groupForm.permissions.includes(permission)
                                      ? "active"
                                      : ""
                                  }
                                  type="button"
                                  aria-pressed={groupForm.permissions.includes(
                                    permission,
                                  )}
                                  onClick={() => togglePermission(permission)}
                                >
                                  {groupForm.permissions.includes(
                                    permission,
                                  ) && <Check size={13} />}
                                  {PERMISSION_LABELS[permission] || permission}
                                </button>
                              ))}
                            </div>
                          </div>
                        );
                      })}
                    </div>

                    <div className="admin-form-actions">
                      <button
                        className="action-button-primary"
                        type="submit"
                        disabled={isSaving || !selectedTenant}
                      >
                        <KeyRound size={15} /> Guardar grupo
                      </button>
                    </div>
                  </form>
                </AdminPanel>
              </div>
            )}
          </>
        )}
      </section>

      <CreateUserModal
        open={createModalOpen}
        onClose={() => setCreateModalOpen(false)}
        areas={tenantAreas}
        groups={tenantScopedGroups}
        onSubmit={handleCreateUser}
      />

      <ManageUserModal
        key={managingRecord?.membershipId || "closed"}
        record={managingRecord}
        onClose={() => setManagingRecord(null)}
        areas={tenantAreas}
        groups={tenantScopedGroups}
        isSelf={
          Boolean(managingRecord) &&
          String(currentUser?.id) === String(managingRecord?.userId)
        }
        isLastActiveAdmin={
          Boolean(managingRecord) &&
          managingRecord?.role === "TENANT_ADMIN" &&
          managingRecord?.isActive === true &&
          activeTenantAdminCount <= 1
        }
        actorIsSuperuser={isGlobalAdmin}
        onSaveProfile={handleManageUser}
        onResetPassword={handleResetUserPassword}
        onSafeDelete={handleSafeDeleteUser}
      />
    </SettingsCenterLayout>
  );
}
