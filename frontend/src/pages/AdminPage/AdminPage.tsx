import { useAuthContext } from "@/app/providers/AuthProvider.tsx";
import { appRoutes } from "@/app/router/routes.ts";
import type { PageProps } from "@/app/router/useAppRouter.ts";
import { isTenantAdmin } from "@/entities/auth/model/auth.user";
import { listUsers } from "@/features/auth/api/user-management.api";
import {
  assignTenantUserGroup,
  createTenant,
  createTenantArea,
  createTenantGroup,
  listTenantAreas,
  listTenantGroups,
  listTenantMemberships,
  listTenants,
  listTenantUserGroups,
  provisionTenantUser,
  TENANT_PERMISSION_OPTIONS,
  updateTenantGroup,
} from "@/features/tenant-admin/api/tenant-admin.api";
import {
  filterTemplatePermissions,
  PERMISSION_CATEGORIES,
  PERMISSION_LABELS,
  ROLE_TEMPLATES,
} from "@/features/tenant-admin/lib/roleTemplates.ts";
import {
  AdminPanel,
  CompactList,
} from "@/features/tenant-admin/ui/AdminPanel.tsx";
import { toError } from "@/shared/lib/errors.ts";
import { SettingsCenterLayout } from "@/widgets/SettingsCenterLayout/SettingsCenterLayout.tsx";
import {
  Building2,
  Check,
  CircleAlert,
  FolderTree,
  Hash,
  KeyRound,
  Loader2,
  Save,
  ShieldCheck,
  Sparkles,
  UserPlus,
  UsersRound,
} from "@/shared/components/Icon";
import type { FormEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./AdminPage.css";

const ROLE_OPTIONS = [
  { value: "TENANT_ADMIN", label: "Administrador de organización" },
  { value: "LEADER", label: "Líder de área" },
  { value: "USER", label: "Usuario" },
];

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
  const [tenantForm, setTenantForm] = useState({ name: "", taxId: "" });
  const [areaForm, setAreaForm] = useState({ name: "", parentAreaId: "" });
  const [userForm, setUserForm] = useState({
    username: "",
    email: "",
    firstName: "",
    lastName: "",
    password: "",
    role: "USER",
    areaId: "",
  });
  const [groupForm, setGroupForm] = useState({
    groupId: "",
    name: "Usuarios",
    description: "",
    permissions: ["view_documents", "download_documents"],
  });
  const [assignGroupForm, setAssignGroupForm] = useState({
    userId: "",
    groupId: "",
  });
  useEffect(() => {
    setAreaForm({ name: "", parentAreaId: "" });
    setUserForm({
      username: "",
      email: "",
      firstName: "",
      lastName: "",
      password: "",
      role: "USER",
      areaId: "",
    });
    setGroupForm({
      groupId: "",
      name: "Usuarios",
      description: "",
      permissions: ["view_documents", "download_documents"],
    });
    setAssignGroupForm({ userId: "", groupId: "" });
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
  const tenantAreas = areas.filter(
    (area) => area.tenantId === selectedTenant?.tenantId,
  );
  const tenantMemberships = memberships.filter(
    (membership) => membership.tenantId === selectedTenant?.tenantId,
  );
  const tenantScopedGroups = tenantGroups.filter(
    (group) => group.tenantId === selectedTenant?.tenantId,
  );
  const isGlobalAdmin = Boolean(currentUser?.isSuperuser);
  const canManage = isTenantAdmin(currentUser);

  const usersById = useMemo(
    () => new Map(users.map((user) => [String(user.id), user])),
    [users],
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

  async function handleCreateTenant(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await runSave(async (assertCurrent) => {
      const tenant = await createTenant(authClient, tenantForm);
      assertCurrent();
      setTenantForm({ name: "", taxId: "" });
      setSelectedTenantId(tenant.tenantId);
    }, "Organización creada correctamente.");
  }

  async function handleCreateArea(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await runSave(async (assertCurrent) => {
      await createTenantArea(authClient, {
        tenantId: selectedTenant.tenantId,
        name: areaForm.name,
        parentAreaId: areaForm.parentAreaId,
      });
      assertCurrent();
      setAreaForm({ name: "", parentAreaId: "" });
    }, "Área creada correctamente.");
  }

  async function handleCreateUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await runSave(async (assertCurrent) => {
      await provisionTenantUser(authClient, {
        ...userForm,
        tenantId: selectedTenant.tenantId,
      });
      assertCurrent();
      setUserForm({
        username: "",
        email: "",
        firstName: "",
        lastName: "",
        password: "",
        role: "USER",
        areaId: "",
      });
    }, "Usuario creado y asignado a la organización.");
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

  async function handleAssignGroup(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await runSave(async (assertCurrent) => {
      await assignTenantUserGroup(authClient, {
        tenantId: selectedTenant.tenantId,
        userId: assignGroupForm.userId,
        groupId: assignGroupForm.groupId,
      });
      assertCurrent();
      setAssignGroupForm({ userId: "", groupId: "" });
    }, "Grupo asignado al usuario.");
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
                  {selectedTenant?.tenantId ||
                    "Crea o selecciona una organización"}
                </span>
              </div>
              <div className="settings-actions-row">
                <button
                  type="button"
                  className={isUsersSection ? "btn-secondary" : "btn-primary"}
                  onClick={() => onNavigate(appRoutes.admin)}
                >
                  Organización y áreas
                </button>
                <button
                  type="button"
                  className={isUsersSection ? "btn-primary" : "btn-secondary"}
                  onClick={() => onNavigate(appRoutes.adminUsers)}
                >
                  Usuarios, grupos y roles
                </button>
              </div>
            </div>

            {!isUsersSection ? (
              <div className="admin-grid">
                {isGlobalAdmin && (
                  <AdminPanel
                    icon={Building2}
                    title="Crear organización"
                    subtitle="Alta de una nueva organización aislada en la plataforma."
                    featured
                  >
                    <form className="admin-form" onSubmit={handleCreateTenant}>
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
                        <button
                          className="action-button-primary"
                          type="submit"
                          disabled={isSaving}
                        >
                          <Save size={15} /> Crear organización
                        </button>
                      </div>
                    </form>
                  </AdminPanel>
                )}

                <AdminPanel
                  icon={FolderTree}
                  title="Áreas"
                  subtitle="Estructura interna de departamentos y unidades."
                >
                  <form className="admin-form" onSubmit={handleCreateArea}>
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
                        {tenantAreas.map((area) => (
                          <option key={area.areaId} value={area.areaId}>
                            {area.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="admin-form-actions">
                      <button
                        className="action-button-primary"
                        type="submit"
                        disabled={isSaving || !selectedTenant}
                      >
                        <Save size={15} /> Crear área
                      </button>
                    </div>
                  </form>
                  <CompactList
                    items={tenantAreas.map((area) => ({
                      id: area.areaId,
                      title: area.name,
                      detail: area.parentAreaId ? "Subárea" : "Área raíz",
                    }))}
                    empty="Sin áreas creadas."
                  />
                </AdminPanel>
              </div>
            ) : (
              <div className="admin-grid">
                <AdminPanel
                  icon={UserPlus}
                  title="Usuarios"
                  subtitle="Crea cuentas y asígnales un área y rol en la organización activa."
                >
                  <form className="admin-form" onSubmit={handleCreateUser}>
                    <div className="admin-two-cols">
                      <label>
                        Usuario
                        <input
                          value={userForm.username}
                          onChange={(event) =>
                            setUserForm({
                              ...userForm,
                              username: event.target.value,
                            })
                          }
                          placeholder="nombre.usuario"
                          required
                        />
                      </label>
                      <label>
                        Correo electrónico
                        <input
                          value={userForm.email}
                          onChange={(event) =>
                            setUserForm({
                              ...userForm,
                              email: event.target.value,
                            })
                          }
                          placeholder="correo@organizacion.com"
                          type="email"
                        />
                      </label>
                    </div>
                    <div className="admin-two-cols">
                      <label>
                        Nombre
                        <input
                          value={userForm.firstName}
                          onChange={(event) =>
                            setUserForm({
                              ...userForm,
                              firstName: event.target.value,
                            })
                          }
                          placeholder="Nombre"
                        />
                      </label>
                      <label>
                        Apellido
                        <input
                          value={userForm.lastName}
                          onChange={(event) =>
                            setUserForm({
                              ...userForm,
                              lastName: event.target.value,
                            })
                          }
                          placeholder="Apellido"
                        />
                      </label>
                    </div>
                    <label>
                      Contraseña inicial
                      <input
                        value={userForm.password}
                        onChange={(event) =>
                          setUserForm({
                            ...userForm,
                            password: event.target.value,
                          })
                        }
                        placeholder="Contraseña inicial (mínimo 8 caracteres)"
                        type="password"
                        required
                      />
                    </label>
                    <div className="admin-two-cols">
                      <label>
                        Rol
                        <select
                          value={userForm.role}
                          onChange={(event) =>
                            setUserForm({
                              ...userForm,
                              role: event.target.value,
                            })
                          }
                        >
                          {ROLE_OPTIONS.map((role) => (
                            <option key={role.value} value={role.value}>
                              {role.label}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Área
                        <select
                          value={userForm.areaId}
                          onChange={(event) =>
                            setUserForm({
                              ...userForm,
                              areaId: event.target.value,
                            })
                          }
                        >
                          <option value="">Sin área</option>
                          {tenantAreas.map((area) => (
                            <option key={area.areaId} value={area.areaId}>
                              {area.name}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>
                    <div className="admin-form-actions">
                      <button
                        className="action-button-primary"
                        type="submit"
                        disabled={isSaving || !selectedTenant}
                      >
                        <UserPlus size={15} /> Crear usuario
                      </button>
                    </div>
                  </form>
                </AdminPanel>

                <AdminPanel
                  icon={ShieldCheck}
                  title="Grupos, plantillas de roles y permisos"
                  subtitle="Aplica una plantilla base o ajusta permisos individuales por categoría."
                >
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

                <AdminPanel
                  icon={UsersRound}
                  title="Asignar grupos"
                  subtitle="Relaciona usuarios con grupos operativos."
                >
                  <form className="admin-form" onSubmit={handleAssignGroup}>
                    <label>
                      Usuario
                      <select
                        value={assignGroupForm.userId}
                        onChange={(event) =>
                          setAssignGroupForm({
                            ...assignGroupForm,
                            userId: event.target.value,
                          })
                        }
                        required
                      >
                        <option value="">Selecciona usuario</option>
                        {tenantMemberships.map((membership) => {
                          const user = usersById.get(membership.userId);
                          return (
                            <option
                              key={membership.membershipId}
                              value={membership.userId}
                            >
                              {user?.username || membership.userId} -{" "}
                              {membership.role}
                            </option>
                          );
                        })}
                      </select>
                    </label>
                    <label>
                      Grupo
                      <select
                        value={assignGroupForm.groupId}
                        onChange={(event) =>
                          setAssignGroupForm({
                            ...assignGroupForm,
                            groupId: event.target.value,
                          })
                        }
                        required
                      >
                        <option value="">Selecciona grupo</option>
                        {tenantScopedGroups.map((group) => (
                          <option key={group.groupId} value={group.groupId}>
                            {group.name}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="admin-form-actions">
                      <button
                        className="action-button-primary"
                        type="submit"
                        disabled={isSaving}
                      >
                        <UsersRound size={15} /> Asignar grupo
                      </button>
                    </div>
                  </form>
                  <CompactList
                    items={tenantUserGroups
                      .filter(
                        (row) => row.tenantId === selectedTenant?.tenantId,
                      )
                      .map((row) => ({
                        id: `${row.userId}-${row.groupId}`,
                        title:
                          usersById.get(row.userId)?.username || row.userId,
                        detail: row.groupName,
                      }))}
                    empty="Sin grupos asignados."
                  />
                </AdminPanel>
              </div>
            )}
          </>
        )}
      </section>
    </SettingsCenterLayout>
  );
}
