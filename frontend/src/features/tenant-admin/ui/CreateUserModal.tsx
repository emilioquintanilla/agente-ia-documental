import { TENANT_ROLE_OPTIONS } from "@/features/tenant-admin/lib/roleTemplates.ts";
import { Check, CircleAlert, UserPlus, X } from "@/shared/components/Icon";
import { ModalDialog } from "@/shared/components/ModalDialog.tsx";
import { toError } from "@/shared/lib/errors.ts";
import type { FormEvent } from "react";
import { useState } from "react";

export interface CreateUserFormValues {
  username: string;
  email: string;
  firstName: string;
  lastName: string;
  password: string;
  role: string;
  areaId: string;
  groupIds: string[];
}

interface CreateUserModalProps {
  open: boolean;
  onClose: () => void;
  areas: { areaId: string; name: string }[];
  groups: { groupId: string; name: string }[];
  onSubmit: (values: CreateUserFormValues) => Promise<void>;
}

const INITIAL_VALUES: CreateUserFormValues = {
  username: "",
  email: "",
  firstName: "",
  lastName: "",
  password: "",
  role: "USER",
  areaId: "",
  groupIds: [],
};

export function CreateUserModal({
  open,
  onClose,
  areas,
  groups,
  onSubmit,
}: CreateUserModalProps) {
  const [form, setForm] = useState<CreateUserFormValues>(INITIAL_VALUES);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!open) return null;

  function toggleGroup(groupId: string) {
    setForm((current) => ({
      ...current,
      groupIds: current.groupIds.includes(groupId)
        ? current.groupIds.filter((id) => id !== groupId)
        : [...current.groupIds, groupId],
    }));
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onSubmit({
        ...form,
        username: form.username.trim(),
        email: form.email.trim(),
        firstName: form.firstName.trim(),
        lastName: form.lastName.trim(),
      });
      setForm(INITIAL_VALUES);
      onClose();
    } catch (caught) {
      setError(toError(caught).message || "No se pudo crear el usuario.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <ModalDialog
      className="modal-panel admin-modal-panel"
      aria-labelledby="create-user-modal-title"
      onClose={busy ? () => {} : onClose}
    >
      <div className="modal-header">
        <div>
          <h2 id="create-user-modal-title">Nuevo usuario</h2>
          <p className="admin-field-hint">
            Crea una cuenta y asigna rol, área y grupos iniciales en un solo
            paso.
          </p>
        </div>
        <button
          type="button"
          className="modal-close"
          aria-label="Cerrar"
          disabled={busy}
          onClick={onClose}
        >
          <X size={18} />
        </button>
      </div>
      <div className="modal-body">
        <form className="admin-form" onSubmit={handleSubmit}>
          {error && (
            <div className="admin-alert error" role="alert">
              <CircleAlert size={17} />
              {error}
            </div>
          )}

          <div className="admin-two-cols">
            <label>
              Usuario
              <input
                value={form.username}
                onChange={(event) =>
                  setForm({ ...form, username: event.target.value })
                }
                placeholder="nombre.usuario"
                maxLength={150}
                required
              />
            </label>
            <label>
              Correo electrónico
              <input
                type="email"
                value={form.email}
                onChange={(event) =>
                  setForm({ ...form, email: event.target.value })
                }
                placeholder="correo@organizacion.com"
                maxLength={254}
              />
            </label>
          </div>

          <div className="admin-two-cols">
            <label>
              Nombre
              <input
                value={form.firstName}
                onChange={(event) =>
                  setForm({ ...form, firstName: event.target.value })
                }
                placeholder="Nombre"
                maxLength={150}
              />
            </label>
            <label>
              Apellido
              <input
                value={form.lastName}
                onChange={(event) =>
                  setForm({ ...form, lastName: event.target.value })
                }
                placeholder="Apellido"
                maxLength={150}
              />
            </label>
          </div>

          <label>
            Contraseña inicial
            <input
              type="password"
              value={form.password}
              onChange={(event) =>
                setForm({ ...form, password: event.target.value })
              }
              placeholder="Mínimo 8 caracteres"
              minLength={8}
              maxLength={128}
              autoComplete="new-password"
              required
            />
          </label>

          <div className="admin-two-cols">
            <label>
              Rol
              <select
                value={form.role}
                onChange={(event) =>
                  setForm({ ...form, role: event.target.value })
                }
              >
                {TENANT_ROLE_OPTIONS.map((role) => (
                  <option key={role.value} value={role.value}>
                    {role.label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Área
              <select
                value={form.areaId}
                onChange={(event) =>
                  setForm({ ...form, areaId: event.target.value })
                }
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

          {groups.length > 0 && (
            <div className="admin-modal-section">
              <span className="admin-field-label">
                Grupos iniciales (opcional)
              </span>
              <div className="permission-picker">
                {groups.map((group) => {
                  const selected = form.groupIds.includes(group.groupId);
                  return (
                    <button
                      key={group.groupId}
                      type="button"
                      className={selected ? "active" : ""}
                      aria-pressed={selected}
                      onClick={() => toggleGroup(group.groupId)}
                    >
                      {selected && <Check size={13} />}
                      {group.name}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <div className="admin-form-actions">
            <button
              type="button"
              className="btn-secondary"
              disabled={busy}
              onClick={onClose}
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="action-button-primary"
              disabled={busy}
            >
              <UserPlus size={15} />
              {busy ? "Creando..." : "Crear usuario"}
            </button>
          </div>
        </form>
      </div>
    </ModalDialog>
  );
}
