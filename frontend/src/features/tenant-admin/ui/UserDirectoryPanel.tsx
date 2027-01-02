import {
  formatTenantRoleLabel,
  TENANT_ROLE_OPTIONS,
} from "@/features/tenant-admin/lib/roleTemplates.ts";
import type { ManagedUserRecord } from "@/features/tenant-admin/ui/ManageUserModal.tsx";
import {
  History,
  Pencil,
  Search,
  UserPlus,
  UsersRound,
} from "@/shared/components/Icon";
import { useMemo, useState } from "react";

interface UserDirectoryPanelProps {
  records: ManagedUserRecord[];
  areas: { areaId: string; name: string }[];
  groups: { groupId: string; name: string }[];
  disabled?: boolean;
  onCreateClick: () => void;
  onManageClick: (record: ManagedUserRecord) => void;
  onViewAuditClick: (record: ManagedUserRecord) => void;
}

function formatLastAccess(isoDate: string | null): string {
  if (!isoDate) return "Nunca";
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return "Nunca";
  return new Intl.DateTimeFormat("es", {
    dateStyle: "medium",
    timeStyle: "short",
  }).format(parsed);
}

export function UserDirectoryPanel({
  records,
  areas,
  groups,
  disabled = false,
  onCreateClick,
  onManageClick,
  onViewAuditClick,
}: UserDirectoryPanelProps) {
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "active" | "inactive"
  >("all");
  const [roleFilter, setRoleFilter] = useState("");
  const [areaFilter, setAreaFilter] = useState("");
  const [groupFilter, setGroupFilter] = useState("");

  const kpis = useMemo(() => {
    let active = 0;
    let inactive = 0;
    let admins = 0;
    for (const item of records) {
      if (item.isActive) active += 1;
      else inactive += 1;
      if (item.role === "TENANT_ADMIN" && item.isActive) admins += 1;
    }
    return { total: records.length, active, inactive, admins };
  }, [records]);

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase("es");
    return records.filter((item) => {
      if (statusFilter === "active" && !item.isActive) return false;
      if (statusFilter === "inactive" && item.isActive) return false;
      if (roleFilter && item.role !== roleFilter) return false;
      if (areaFilter === "__none__" && item.areaId) return false;
      if (areaFilter && areaFilter !== "__none__" && item.areaId !== areaFilter)
        return false;
      if (groupFilter && !item.groupIds.includes(groupFilter)) return false;
      if (!q) return true;
      return (
        item.displayName.toLocaleLowerCase("es").includes(q) ||
        item.username.toLocaleLowerCase("es").includes(q) ||
        item.email.toLocaleLowerCase("es").includes(q)
      );
    });
  }, [records, query, statusFilter, roleFilter, areaFilter, groupFilter]);

  return (
    <section
      className="admin-panel admin-panel--directory"
      aria-label="Directorio de usuarios"
    >
      <div className="admin-panel-head admin-directory-head">
        <div className="admin-directory-title-group">
          <div className="admin-panel-icon" aria-hidden="true">
            <UsersRound size={18} />
          </div>
          <div>
            <h2>Directorio de usuarios</h2>
            <p>
              Consulta estado, rol, área, grupos y último acceso de cada miembro
              de la organización.
            </p>
          </div>
        </div>
        <button
          type="button"
          className="action-button-primary"
          disabled={disabled}
          onClick={onCreateClick}
        >
          <UserPlus size={15} />+ Nuevo usuario
        </button>
      </div>

      <div
        className="admin-kpi-grid"
        aria-label="Resumen de cuentas de la organización"
      >
        <div className="admin-kpi-card">
          <span className="admin-kpi-label">Total</span>
          <strong className="admin-kpi-value">{kpis.total}</strong>
        </div>
        <div className="admin-kpi-card">
          <span className="admin-kpi-label">Activos</span>
          <strong className="admin-kpi-value">{kpis.active}</strong>
        </div>
        <div className="admin-kpi-card">
          <span className="admin-kpi-label">Inactivos</span>
          <strong className="admin-kpi-value">{kpis.inactive}</strong>
        </div>
        <div className="admin-kpi-card">
          <span className="admin-kpi-label">Administradores</span>
          <strong className="admin-kpi-value">{kpis.admins}</strong>
        </div>
      </div>

      <div className="admin-directory-filters">
        <label className="admin-search-field">
          <span className="sr-only">Buscar usuario</span>
          <div className="admin-input-with-icon">
            <Search size={15} />
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Buscar por nombre, usuario o correo..."
            />
          </div>
        </label>

        <label className="admin-filter-select">
          <span className="sr-only">Filtrar por estado</span>
          <select
            aria-label="Filtrar por estado"
            value={statusFilter}
            onChange={(event) =>
              setStatusFilter(
                event.target.value as "all" | "active" | "inactive",
              )
            }
          >
            <option value="all">Todos los estados</option>
            <option value="active">Activos</option>
            <option value="inactive">Inactivos</option>
          </select>
        </label>

        <label className="admin-filter-select">
          <span className="sr-only">Filtrar por rol</span>
          <select
            aria-label="Filtrar por rol"
            value={roleFilter}
            onChange={(event) => setRoleFilter(event.target.value)}
          >
            <option value="">Todos los roles</option>
            {TENANT_ROLE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <label className="admin-filter-select">
          <span className="sr-only">Filtrar por área</span>
          <select
            aria-label="Filtrar por área"
            value={areaFilter}
            onChange={(event) => setAreaFilter(event.target.value)}
          >
            <option value="">Todas las áreas</option>
            <option value="__none__">Sin área</option>
            {areas.map((area) => (
              <option key={area.areaId} value={area.areaId}>
                {area.name}
              </option>
            ))}
          </select>
        </label>

        <label className="admin-filter-select">
          <span className="sr-only">Filtrar por grupo</span>
          <select
            aria-label="Filtrar por grupo"
            value={groupFilter}
            onChange={(event) => setGroupFilter(event.target.value)}
          >
            <option value="">Todos los grupos</option>
            {groups.map((group) => (
              <option key={group.groupId} value={group.groupId}>
                {group.name}
              </option>
            ))}
          </select>
        </label>
      </div>

      {filtered.length === 0 ? (
        <p className="admin-empty-list">
          No hay usuarios que coincidan con los filtros seleccionados.
        </p>
      ) : (
        <div className="admin-user-list" role="list">
          {filtered.map((item) => (
            <article
              key={item.membershipId}
              className="admin-user-row"
              role="listitem"
            >
              <div className="admin-user-identity">
                <div className="admin-user-name-line">
                  <strong>{item.displayName}</strong>
                  <span
                    className={`admin-status-badge ${item.isActive ? "is-active" : "is-inactive"}`}
                  >
                    {item.isActive ? "Activo" : "Inactivo"}
                  </span>
                </div>
                <span className="admin-user-sub">
                  @{item.username}
                  {item.email ? ` · ${item.email}` : ""}
                </span>
              </div>

              <div className="admin-user-meta-grid">
                <div className="admin-user-meta-cell">
                  <span className="admin-meta-caption">Rol</span>
                  <span>{formatTenantRoleLabel(item.role)}</span>
                </div>
                <div className="admin-user-meta-cell">
                  <span className="admin-meta-caption">Área</span>
                  <span>{item.areaName || "Sin área"}</span>
                </div>
                <div className="admin-user-meta-cell">
                  <span className="admin-meta-caption">Grupos</span>
                  <span>
                    {item.groupNames.length > 0
                      ? item.groupNames.join(", ")
                      : "Sin grupos"}
                  </span>
                </div>
                <div className="admin-user-meta-cell">
                  <span className="admin-meta-caption">Último acceso</span>
                  <span>{formatLastAccess(item.lastLogin)}</span>
                </div>
              </div>

              <div className="admin-user-actions">
                <button
                  type="button"
                  className="btn-secondary admin-row-btn"
                  disabled={disabled}
                  onClick={() => onManageClick(item)}
                >
                  <Pencil size={14} /> Gestionar
                </button>
                <button
                  type="button"
                  className="btn-secondary admin-row-btn"
                  onClick={() => onViewAuditClick(item)}
                >
                  <History size={14} /> Auditoría
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}
