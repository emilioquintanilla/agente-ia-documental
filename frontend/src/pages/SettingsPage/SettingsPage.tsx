import { useAuthContext } from "@/app/providers/AuthProvider.tsx";
import { useConversationsContext } from "@/app/providers/ConversationsProvider.tsx";
import { useTheme } from "@/app/providers/ThemeProvider.tsx";
import { useUiCapabilities } from "@/app/providers/UiCapabilitiesProvider.tsx";
import { useUiPreferences } from "@/app/providers/UiPreferencesProvider.tsx";
import {
  buildDefaultWorkspaceBranding,
  type UiDensity,
  type UiReadingSize,
  type WorkspaceBranding,
} from "@/app/providers/uiPreferences.ts";
import { appRoutes } from "@/app/router/routes.ts";
import type { Navigate } from "@/app/router/useAppRouter.ts";
import { changePassword } from "@/features/auth/api/user-management.api.ts";
import { listDocumentIssues } from "@/features/document-access/api/document-access.api.ts";
import { searchDocuments } from "@/features/document-search/api/document-search.api.ts";
import { SUPPORTED_DOCUMENT_FORMATS_LABEL } from "@/features/documents/lib/supported-formats.ts";
import { ProfilePermissions } from "@/features/profile/components/ProfilePermissions.tsx";
import { toError } from "@/shared/lib/errors.ts";
import { formatDate } from "@/shared/utils/format.ts";
import {
  SettingsCenterLayout,
  type SettingsSectionId,
} from "@/widgets/SettingsCenterLayout/SettingsCenterLayout.tsx";
import {
  BookOpenCheck,
  Check,
  CheckCircle2,
  Database,
  FileCheck2,
  Keyboard,
  Lock,
  LogOut,
  Monitor,
  Moon,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  XCircle,
} from "@/shared/components/Icon";
import { useCallback, useEffect, useState, type FormEvent } from "react";

interface SettingsPageProps {
  activeRoute: string;
  onNavigate: Navigate;
}

const ROUTE_TO_SECTION: Record<
  string,
  { id: SettingsSectionId; title: string; subtitle: string }
> = {
  [appRoutes.settingsPermissions]: {
    id: "permissions",
    title: "Mis permisos y alcance",
    subtitle:
      "Consulta de forma transparente qué módulos y acciones están habilitados para tu cuenta en el espacio activo.",
  },
  [appRoutes.settingsSecurity]: {
    id: "security",
    title: "Seguridad y sesión",
    subtitle:
      "Actualiza tu contraseña de acceso y administra la sesión activa de tu cuenta.",
  },
  [appRoutes.settingsAppearance]: {
    id: "appearance",
    title: "Apariencia y lectura",
    subtitle:
      "Ajusta el tema visual, la densidad de interfaz y el tamaño de lectura del chat y visor documental.",
  },
  [appRoutes.settingsAssistant]: {
    id: "assistant",
    title: "Personalización del asistente",
    subtitle:
      "Define cómo te saluda el asistente y qué ayudas iniciales aparecen al abrir un nuevo chat.",
  },
  [appRoutes.settingsShortcuts]: {
    id: "shortcuts",
    title: "Notificaciones y atajos",
    subtitle:
      "Controla el indicador de avisos en la barra lateral y repasa los atajos de teclado de KronDocs.",
  },
  [appRoutes.settingsPrivacy]: {
    id: "privacy",
    title: "Privacidad y soberanía",
    subtitle:
      "Cómo protege KronDocs tus documentos, el procesamiento local, el aislamiento por espacio y las citas verificables.",
  },
  [appRoutes.settingsUsage]: {
    id: "usage",
    title: "Uso y capacidad del espacio",
    subtitle:
      "Resumen real de documentos por estado de vigencia, incidencias pendientes y formatos soportados.",
  },
  [appRoutes.settingsHistory]: {
    id: "history",
    title: "Historial y datos",
    subtitle:
      "Revisa y depura tus conversaciones recientes guardadas en el espacio actual.",
  },
  [appRoutes.settingsGuide]: {
    id: "guide",
    title: "Guía rápida de uso",
    subtitle:
      "Buenas prácticas para consultar documentos, verificar citas y gestionar versiones vigentes, borradores y obsoletos.",
  },
  [appRoutes.settingsAbout]: {
    id: "about",
    title: "Acerca de KronDocs",
    subtitle:
      "Información general de la plataforma de inteligencia documental institucional.",
  },
  [appRoutes.settingsWorkspace]: {
    id: "workspace",
    title: "Personalización del espacio",
    subtitle:
      "Configura la identidad visible, el aviso de confidencialidad y los accesos rápidos del chat para tu organización.",
  },
};

export function SettingsPage({ activeRoute, onNavigate }: SettingsPageProps) {
  const meta =
    ROUTE_TO_SECTION[activeRoute] ||
    ROUTE_TO_SECTION[appRoutes.settingsAppearance];

  return (
    <SettingsCenterLayout
      activeSection={meta.id}
      title={meta.title}
      subtitle={meta.subtitle}
      onNavigate={onNavigate}
    >
      {meta.id === "permissions" && <PermissionsSection />}
      {meta.id === "security" && <SecuritySection />}
      {meta.id === "appearance" && <AppearanceSection />}
      {meta.id === "assistant" && <AssistantSection />}
      {meta.id === "shortcuts" && <ShortcutsSection />}
      {meta.id === "privacy" && <PrivacySection />}
      {meta.id === "usage" && <UsageSection onNavigate={onNavigate} />}
      {meta.id === "history" && <HistorySection onNavigate={onNavigate} />}
      {meta.id === "guide" && <GuideSection />}
      {meta.id === "about" && <AboutSection />}
      {meta.id === "workspace" && <WorkspaceBrandingSection />}
    </SettingsCenterLayout>
  );
}

function PermissionsSection() {
  const { currentUser } = useAuthContext();
  const capabilities = useUiCapabilities();

  const activeTenant = currentUser?.tenantMemberships?.find(
    (membership) => membership.tenant_id === currentUser.activeTenantId,
  );

  const capabilityRows = [
    {
      label: "Chat documental y Knowledge Studio",
      detail: "Consultar documentos autorizados y generar entregables.",
      enabled: capabilities.canUseChat,
    },
    {
      label: "Subir, editar y versionar documentos",
      detail: "Cargar archivos, editar Markdown indexado y gestionar vigencia.",
      enabled: capabilities.canUploadDocuments,
    },
    {
      label: "Conectores e importación masiva",
      detail: "Importar lotes Markdown/ZIP o conectar Google Drive.",
      enabled: capabilities.canUseIntegrations,
    },
    {
      label: "Administración de organización y auditoría",
      detail: "Gestionar áreas, usuarios, grupos, permisos y registros.",
      enabled: capabilities.canAdmin && capabilities.showAdminSection,
    },
    {
      label: "Configuración del motor IA y conversión",
      detail: "Ajustar proveedor de generación y nivel de conversión local.",
      enabled:
        capabilities.canManageAiSettings && capabilities.showAdminSection,
    },
  ];

  return (
    <>
      <section className="settings-card">
        <div className="settings-card-header">
          <div>
            <h2>Resumen de acceso activo</h2>
            <p>
              Estos permisos reflejan tu rol efectivo en el espacio de trabajo
              actual.
            </p>
          </div>
          <span
            className={`role-badge role-badge--${capabilities.effectiveRoleLabel.toLowerCase()}`}
          >
            {capabilities.effectiveRoleLabel}
          </span>
        </div>

        <div className="settings-kv-list">
          <div className="settings-kv-item">
            <span>Rol efectivo</span>
            <strong>{capabilities.effectiveRoleLabel}</strong>
          </div>
          <div className="settings-kv-item">
            <span>Espacio activo</span>
            <strong>{activeTenant?.tenant_name || "Espacio principal"}</strong>
          </div>
          <div className="settings-kv-item">
            <span>Modo de vista</span>
            <strong>
              {capabilities.simulatingUserView
                ? "Simulación de usuario estándar"
                : "Vista normal según rol"}
            </strong>
          </div>
        </div>
      </section>

      <section className="settings-card">
        <div className="settings-card-header">
          <div>
            <h2>Matriz de capacidades</h2>
            <p>
              Vista de solo lectura de las funciones habilitadas para tu cuenta.
            </p>
          </div>
        </div>

        {capabilityRows.map((row) => (
          <div key={row.label} className="settings-toggle-row">
            <div className="settings-toggle-copy">
              <strong>{row.label}</strong>
              <small>{row.detail}</small>
            </div>
            <span
              className={`settings-status-pill ${row.enabled ? "is-enabled" : ""}`.trim()}
            >
              {row.enabled ? (
                <>
                  <CheckCircle2 size={14} aria-hidden="true" />
                  <span>Habilitado</span>
                </>
              ) : (
                <>
                  <XCircle size={14} aria-hidden="true" />
                  <span>No asignado</span>
                </>
              )}
            </span>
          </div>
        ))}
      </section>

      <ProfilePermissions user={currentUser} />
    </>
  );
}

function SecuritySection() {
  const { authClient, currentUser, logout } = useAuthContext();
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [saving, setSaving] = useState(false);
  const [revokingAll, setRevokingAll] = useState(false);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  async function handlePasswordSubmit(event: FormEvent) {
    event.preventDefault();
    setMessage("");
    setError("");
    if (!oldPassword || !newPassword) {
      setError("Completa tu contraseña actual y la nueva contraseña.");
      return;
    }
    if (newPassword.length < 8) {
      setError("La nueva contraseña debe tener al menos 8 caracteres.");
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("La confirmación no coincide con la nueva contraseña.");
      return;
    }
    setSaving(true);
    try {
      await changePassword(authClient, oldPassword, newPassword);
      setOldPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setMessage("Contraseña actualizada correctamente.");
    } catch (err) {
      setError(toError(err).message || "No se pudo actualizar la contraseña.");
    } finally {
      setSaving(false);
    }
  }

  async function handleLogoutAll() {
    if (!authClient || revokingAll) return;
    setRevokingAll(true);
    setError("");
    try {
      await authClient("/api/users/logout-all/", { method: "POST" });
    } catch {
      // Continúa con cierre local aunque la revocación remota falle.
    } finally {
      setRevokingAll(false);
      logout();
    }
  }

  const passwordInputType = showPasswords ? "text" : "password";

  return (
    <>
      <section className="settings-card">
        <div className="settings-card-header">
          <div>
            <h2>Cambiar contraseña</h2>
            <p>
              Utiliza una contraseña segura de al menos 8 caracteres para
              proteger el acceso a tu documentación.
            </p>
          </div>
          <Lock size={18} aria-hidden="true" />
        </div>

        <form
          onSubmit={(event) => void handlePasswordSubmit(event)}
          className="settings-center-body"
        >
          <div className="settings-field">
            <label htmlFor="settings-old-password">Contraseña actual</label>
            <input
              id="settings-old-password"
              type={passwordInputType}
              autoComplete="current-password"
              maxLength={128}
              value={oldPassword}
              onChange={(event) => setOldPassword(event.target.value)}
              required
            />
          </div>
          <div className="settings-grid-2">
            <div className="settings-field">
              <label htmlFor="settings-new-password">Nueva contraseña</label>
              <input
                id="settings-new-password"
                type={passwordInputType}
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                value={newPassword}
                onChange={(event) => setNewPassword(event.target.value)}
                required
              />
            </div>
            <div className="settings-field">
              <label htmlFor="settings-confirm-password">
                Confirmar nueva contraseña
              </label>
              <input
                id="settings-confirm-password"
                type={passwordInputType}
                autoComplete="new-password"
                minLength={8}
                maxLength={128}
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                required
              />
            </div>
          </div>

          <label
            style={{
              display: "inline-flex",
              alignItems: "center",
              gap: 8,
              fontSize: "0.84rem",
              cursor: "pointer",
            }}
          >
            <input
              type="checkbox"
              checked={showPasswords}
              onChange={(event) => setShowPasswords(event.target.checked)}
            />
            <span>Mostrar contraseñas</span>
          </label>

          {error && (
            <p className="inline-error" role="alert">
              {error}
            </p>
          )}
          {message && (
            <p className="inline-success" role="status">
              {message}
            </p>
          )}

          <div className="settings-actions-row">
            <button type="submit" className="btn-primary" disabled={saving}>
              {saving ? "Actualizando…" : "Actualizar contraseña"}
            </button>
          </div>
        </form>
      </section>

      <section className="settings-card">
        <div className="settings-card-header">
          <div>
            <h2>Sesión actual</h2>
            <p>
              Tu sesión está protegida con tokens firmados y verificación
              aislada por organización.
            </p>
          </div>
        </div>
        <div className="settings-kv-list">
          <div className="settings-kv-item">
            <span>Usuario</span>
            <strong>{currentUser?.username || "Sesión activa"}</strong>
          </div>
          <div className="settings-kv-item">
            <span>Correo registrado</span>
            <strong>{currentUser?.email || "Sin correo"}</strong>
          </div>
          {currentUser?.lastLogin && (
            <div className="settings-kv-item">
              <span>Último acceso</span>
              <strong>{formatDate(currentUser.lastLogin)}</strong>
            </div>
          )}
          {currentUser?.dateJoined && (
            <div className="settings-kv-item">
              <span>Cuenta creada</span>
              <strong>{formatDate(currentUser.dateJoined)}</strong>
            </div>
          )}
        </div>
        <div className="settings-actions-row">
          <button
            type="button"
            className="btn-secondary"
            disabled={revokingAll}
            onClick={() => void handleLogoutAll()}
          >
            <LogOut size={15} aria-hidden="true" />
            <span>
              {revokingAll
                ? "Cerrando sesiones…"
                : "Cerrar sesión en todos los dispositivos"}
            </span>
          </button>
          <button type="button" className="btn-danger" onClick={() => logout()}>
            <LogOut size={15} aria-hidden="true" />
            <span>Cerrar sesión de forma segura</span>
          </button>
        </div>
      </section>
    </>
  );
}

function AppearanceSection() {
  const { preference, setPreference } = useTheme();
  const { preferences, updatePreferences } = useUiPreferences();

  return (
    <>
      <section className="settings-card">
        <div className="settings-card-header">
          <div>
            <h2>Tema de color</h2>
            <p>
              Cambia entre modo oscuro, modo claro o sigue la preferencia del
              sistema operativo.
            </p>
          </div>
        </div>
        <div
          className="settings-segmented"
          role="group"
          aria-label="Seleccionar tema"
        >
          {(
            [
              { id: "dark", label: "Oscuro", icon: Moon },
              { id: "light", label: "Claro", icon: Sun },
              { id: "system", label: "Sistema", icon: Monitor },
            ] as const
          ).map((option) => (
            <button
              key={option.id}
              type="button"
              className={`settings-segmented-btn ${preference === option.id ? "active" : ""}`.trim()}
              aria-pressed={preference === option.id}
              onClick={() => setPreference(option.id)}
            >
              <option.icon size={15} aria-hidden="true" />
              <span>{option.label}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="settings-card">
        <div className="settings-card-header">
          <div>
            <h2>Densidad de la interfaz</h2>
            <p>
              Ajusta el espaciado en tarjetas de biblioteca, paneles y listados.
            </p>
          </div>
        </div>
        <div
          className="settings-segmented"
          role="group"
          aria-label="Densidad de interfaz"
        >
          {(
            [
              { id: "comfortable", label: "Cómoda" },
              { id: "compact", label: "Compacta" },
            ] as { id: UiDensity; label: string }[]
          ).map((option) => (
            <button
              key={option.id}
              type="button"
              className={`settings-segmented-btn ${preferences.density === option.id ? "active" : ""}`.trim()}
              aria-pressed={preferences.density === option.id}
              onClick={() => updatePreferences({ density: option.id })}
            >
              <span>{option.label}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="settings-card">
        <div className="settings-card-header">
          <div>
            <h2>Tamaño de lectura</h2>
            <p>
              Se aplica a las respuestas del chat documental y a la vista de
              texto indexado en el visor.
            </p>
          </div>
        </div>
        <div
          className="settings-segmented"
          role="group"
          aria-label="Tamaño de lectura"
        >
          {(
            [
              { id: "sm", label: "Pequeño" },
              { id: "md", label: "Estándar" },
              { id: "lg", label: "Amplio" },
            ] as { id: UiReadingSize; label: string }[]
          ).map((option) => (
            <button
              key={option.id}
              type="button"
              className={`settings-segmented-btn ${preferences.readingSize === option.id ? "active" : ""}`.trim()}
              aria-pressed={preferences.readingSize === option.id}
              onClick={() => updatePreferences({ readingSize: option.id })}
            >
              <span>{option.label}</span>
            </button>
          ))}
        </div>
      </section>
    </>
  );
}

function AssistantSection() {
  const { preferences, updatePreferences, resetPreferences } =
    useUiPreferences();
  const [savedNote, setSavedNote] = useState("");

  function handleSaveAlias(event: FormEvent) {
    event.preventDefault();
    setSavedNote("Preferencias del asistente guardadas.");
    window.setTimeout(() => setSavedNote(""), 2500);
  }

  return (
    <section className="settings-card">
      <div className="settings-card-header">
        <div>
          <h2>Saludo y pantalla de inicio del chat</h2>
          <p>
            Personaliza tu experiencia al iniciar nuevas consultas sin afectar a
            otros usuarios.
          </p>
        </div>
        <Sparkles size={18} aria-hidden="true" />
      </div>

      <form onSubmit={handleSaveAlias} className="settings-center-body">
        <div className="settings-field">
          <label htmlFor="settings-greeting-alias">
            Nombre preferido en el saludo (opcional)
          </label>
          <input
            id="settings-greeting-alias"
            type="text"
            maxLength={60}
            value={preferences.greetingAlias}
            onChange={(event) =>
              updatePreferences({ greetingAlias: event.target.value })
            }
            placeholder="Ej. Ana o Equipo de Operaciones (si queda vacío se usa tu perfil)"
          />
        </div>

        <label className="settings-toggle-row">
          <span className="settings-toggle-copy">
            <strong>Mostrar mi nombre en el saludo inicial</strong>
            <small>
              Muestra «Buenos días, [Nombre]» en lugar de un saludo genérico.
            </small>
          </span>
          <input
            type="checkbox"
            checked={preferences.showGreetingByName}
            onChange={(event) =>
              updatePreferences({ showGreetingByName: event.target.checked })
            }
          />
        </label>

        <label className="settings-toggle-row">
          <span className="settings-toggle-copy">
            <strong>Mostrar cápsulas de arranque rápido</strong>
            <small>
              Presenta los 4 accesos sugeridos debajo del compositor al abrir un
              chat vacío.
            </small>
          </span>
          <input
            type="checkbox"
            checked={preferences.showStarterPills}
            onChange={(event) =>
              updatePreferences({ showStarterPills: event.target.checked })
            }
          />
        </label>

        {savedNote && (
          <p className="inline-success" role="status">
            {savedNote}
          </p>
        )}

        <div className="settings-actions-row">
          <button type="submit" className="btn-primary">
            <Check size={15} aria-hidden="true" />
            <span>Guardar preferencias</span>
          </button>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => {
              resetPreferences();
              setSavedNote("Preferencias restablecidas.");
            }}
          >
            <RotateCcw size={15} aria-hidden="true" />
            <span>Restablecer</span>
          </button>
        </div>
      </form>
    </section>
  );
}

function ShortcutsSection() {
  const { preferences, updatePreferences } = useUiPreferences();

  const shortcuts = [
    { keys: "Ctrl + K", desc: "Abrir búsqueda rápida de vistas y comandos" },
    { keys: "Ctrl + /", desc: "Mostrar modal de atajos de teclado" },
    { keys: "Enter", desc: "Enviar pregunta en el chat documental" },
    { keys: "Mayús + Enter", desc: "Insertar salto de línea en el compositor" },
    { keys: "Esc", desc: "Cerrar menús flotantes, popovers y modales" },
  ];

  return (
    <>
      <section className="settings-card">
        <div className="settings-card-header">
          <div>
            <h2>Indicador de notificaciones</h2>
            <p>
              Controla si se muestra el contador numérico de avisos sin leer en
              la barra lateral.
            </p>
          </div>
        </div>
        <label className="settings-toggle-row">
          <span className="settings-toggle-copy">
            <strong>Mostrar contador de notificaciones sin leer</strong>
            <small>
              Puedes seguir abriendo el panel de notificaciones en cualquier
              momento.
            </small>
          </span>
          <input
            type="checkbox"
            checked={preferences.showNotificationBadge}
            onChange={(event) =>
              updatePreferences({
                showNotificationBadge: event.target.checked,
              })
            }
          />
        </label>
      </section>

      <section className="settings-card">
        <div className="settings-card-header">
          <div>
            <h2>Atajos de teclado</h2>
            <p>Navega más rápido por el espacio de trabajo sin usar ratón.</p>
          </div>
          <button
            type="button"
            className="btn-secondary"
            onClick={() =>
              window.dispatchEvent(
                new CustomEvent("krondocs:open-shortcuts-modal"),
              )
            }
          >
            <Keyboard size={15} aria-hidden="true" />
            <span>Abrir guía de atajos</span>
          </button>
        </div>

        {shortcuts.map((item) => (
          <div key={item.keys} className="settings-toggle-row">
            <span className="settings-toggle-copy">
              <strong>{item.desc}</strong>
            </span>
            <kbd className="settings-status-pill">{item.keys}</kbd>
          </div>
        ))}
      </section>
    </>
  );
}

function PrivacySection() {
  const pillars = [
    {
      title: "Conversión e indexación 100 % local",
      body: "Los archivos PDF y de oficina se convierten a Markdown y se vectorizan localmente dentro de tu propia infraestructura, sin enviar documentos originales a servicios de conversión externos.",
    },
    {
      title: "Respuestas con citas verificables",
      body: "El asistente responde sobre los fragmentos autorizados de tu biblioteca e incluye micro-citas clicables para abrir el extracto exacto antes de tomar decisiones.",
    },
    {
      title: "Aislamiento por organización y permisos",
      body: "Cada consulta filtra automáticamente los documentos según tu espacio activo, tus permisos de acceso y el estado de vigencia (por defecto solo documentos Vigentes).",
    },
    {
      title: "Trazabilidad y archivo original intacto",
      body: "Las ediciones de Markdown, cambios de vigencia, nuevas versiones y descargas preservan siempre el archivo original para auditoría y control interno.",
    },
  ];

  return (
    <section className="settings-card">
      <div className="settings-card-header">
        <div>
          <h2>Compromiso de privacidad y control institucional</h2>
          <p>
            Principios operativos activos en esta instalación de KronDocs —
            Document Intelligence.
          </p>
        </div>
        <ShieldCheck size={18} aria-hidden="true" />
      </div>
      <div className="settings-grid-2">
        {pillars.map((pillar) => (
          <div key={pillar.title} className="settings-kv-item">
            <span>{pillar.title}</span>
            <p
              style={{
                margin: "4px 0 0",
                fontSize: "0.85rem",
                color: "var(--foreground-muted)",
                lineHeight: 1.5,
              }}
            >
              {pillar.body}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}

function UsageSection({ onNavigate }: { onNavigate: Navigate }) {
  const { documentSearchClient, documentAccessClient } = useAuthContext();
  const [loading, setLoading] = useState(true);
  const [counts, setCounts] = useState({
    active: 0,
    draft: 0,
    superseded: 0,
    issues: 0,
  });

  const refreshCounts = useCallback(async () => {
    setLoading(true);
    try {
      const [activeRes, draftRes, supersededRes, issuesRes] = await Promise.all(
        [
          searchDocuments(documentSearchClient, {
            lifecycleStatus: "ACTIVE",
            limit: 1,
          }).catch(() => ({ total: 0 })),
          searchDocuments(documentSearchClient, {
            lifecycleStatus: "DRAFT",
            limit: 1,
          }).catch(() => ({ total: 0 })),
          searchDocuments(documentSearchClient, {
            lifecycleStatus: "SUPERSEDED",
            limit: 1,
          }).catch(() => ({ total: 0 })),
          listDocumentIssues(documentAccessClient, 0).catch(() => ({
            items: [],
          })),
        ],
      );
      setCounts({
        active: Number(activeRes.total || 0),
        draft: Number(draftRes.total || 0),
        superseded: Number(supersededRes.total || 0),
        issues: Number(issuesRes.items.length || 0),
      });
    } finally {
      setLoading(false);
    }
  }, [documentSearchClient, documentAccessClient]);

  useEffect(() => {
    void refreshCounts();
  }, [refreshCounts]);

  const totalDocs = counts.active + counts.draft + counts.superseded;

  return (
    <>
      <section className="settings-card">
        <div className="settings-card-header">
          <div>
            <h2>Inventario documental del espacio</h2>
            <p>
              Conteo en tiempo real de documentos autorizados según su estado de
              vigencia.
            </p>
          </div>
          <button
            type="button"
            className="btn-secondary"
            onClick={() => void refreshCounts()}
            disabled={loading}
          >
            <RefreshCw
              size={14}
              className={loading ? "spin-icon" : ""}
              aria-hidden="true"
            />
            <span>Actualizar</span>
          </button>
        </div>

        <div className="settings-kv-list">
          <div className="settings-kv-item">
            <span>Total indexados</span>
            <strong>{loading ? "…" : totalDocs}</strong>
          </div>
          <div className="settings-kv-item">
            <span>Vigentes</span>
            <strong>{loading ? "…" : counts.active}</strong>
          </div>
          <div className="settings-kv-item">
            <span>Borradores</span>
            <strong>{loading ? "…" : counts.draft}</strong>
          </div>
          <div className="settings-kv-item">
            <span>Obsoletos</span>
            <strong>{loading ? "…" : counts.superseded}</strong>
          </div>
          <div className="settings-kv-item">
            <span>Pendientes / Fallidos</span>
            <strong>{loading ? "…" : counts.issues}</strong>
          </div>
        </div>

        <div className="settings-actions-row">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => onNavigate(appRoutes.documents)}
          >
            <Database size={15} aria-hidden="true" />
            <span>Ir a Documentos</span>
          </button>
        </div>
      </section>

      <section className="settings-card">
        <div className="settings-card-header">
          <div>
            <h2>Formatos y límites operativos</h2>
            <p>
              Capacidades estándar configuradas para carga y conversión de
              archivos.
            </p>
          </div>
        </div>
        <div className="settings-kv-list">
          <div className="settings-kv-item">
            <span>Formatos compatibles</span>
            <strong>{SUPPORTED_DOCUMENT_FORMATS_LABEL}</strong>
          </div>
          <div className="settings-kv-item">
            <span>Tamaño máximo por archivo</span>
            <strong>20 MiB por carga individual</strong>
          </div>
          <div className="settings-kv-item">
            <span>Estado de servicios</span>
            <strong>Operativo (búsqueda e indexación local)</strong>
          </div>
        </div>
      </section>
    </>
  );
}

function HistorySection({ onNavigate }: { onNavigate: Navigate }) {
  const conversationsContext = useConversationsContext();
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const conversations = conversationsContext?.conversations || [];

  async function handleDelete(id: string) {
    if (!conversationsContext) return;
    setDeletingId(id);
    try {
      await conversationsContext.deleteConversation(id);
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <section className="settings-card">
      <div className="settings-card-header">
        <div>
          <h2>Conversaciones recientes ({conversations.length})</h2>
          <p>
            Administra tu historial de consultas en el espacio actual. Eliminar
            un chat no borra ningún documento de la biblioteca.
          </p>
        </div>
      </div>

      {conversations.length === 0 ? (
        <p style={{ margin: 0, color: "var(--foreground-muted)" }}>
          No tienes conversaciones guardadas todavía.
        </p>
      ) : (
        conversations.map((conversation) => (
          <div key={conversation.id} className="settings-toggle-row">
            <div className="settings-toggle-copy">
              <strong>{conversation.title || "Conversación sin título"}</strong>
              <small>
                Actualizada:{" "}
                {conversation.updatedAt
                  ? formatDate(new Date(conversation.updatedAt).toISOString())
                  : "Reciente"}
              </small>
            </div>
            <div className="settings-actions-row">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => {
                  conversationsContext?.setActiveId(conversation.id);
                  onNavigate(appRoutes.chat);
                }}
              >
                Abrir
              </button>
              <button
                type="button"
                className="btn-danger"
                disabled={deletingId === conversation.id}
                onClick={() => void handleDelete(conversation.id)}
                aria-label={`Eliminar conversación ${conversation.title}`}
              >
                <Trash2 size={14} aria-hidden="true" />
                <span>Eliminar</span>
              </button>
            </div>
          </div>
        ))
      )}
    </section>
  );
}

function GuideSection() {
  const steps = [
    {
      title: "1. Sube y valida tus documentos",
      body: "Desde Documentos → + Agregar puedes subir archivos PDF, Word, Excel, PowerPoint, Markdown o texto plano. Cada archivo conserva su original intacto y genera texto estructurado indexado.",
    },
    {
      title: "2. Controla la vigencia y versiones",
      body: "Usa los estados Vigente, Borrador y Obsoleto para gobernar qué información responde el chat por defecto. Al subir una nueva versión vigente, la anterior pasa a Obsoleto automáticamente.",
    },
    {
      title: "3. Verifica cada cita en el chat",
      body: "Haz clic en cualquier micro-badge numérico dentro de una respuesta para inspeccionar el fragmento literal y el documento fuente. También puedes fijar 1 o varios documentos específicos para comparar.",
    },
    {
      title: "4. Genera entregables en Knowledge Studio",
      body: "Selecciona documentos vigentes en Studio para redactar resúmenes ejecutivos, fichas técnicas o documentos de trabajo listos para guardar o exportar.",
    },
  ];

  return (
    <section className="settings-card">
      <div className="settings-card-header">
        <div>
          <h2>Guía rápida de trabajo en KronDocs</h2>
          <p>
            Flujo recomendado para operar con precisión y trazabilidad
            documental.
          </p>
        </div>
        <BookOpenCheck size={18} aria-hidden="true" />
      </div>
      <div className="settings-grid-2">
        {steps.map((step) => (
          <div key={step.title} className="settings-kv-item">
            <span>{step.title}</span>
            <p
              style={{
                margin: "4px 0 0",
                fontSize: "0.85rem",
                color: "var(--foreground-muted)",
                lineHeight: 1.5,
              }}
            >
              {step.body}
            </p>
          </div>
        ))}
      </div>
    </section>
  );
}

function AboutSection() {
  return (
    <section className="settings-card">
      <div className="settings-card-header">
        <div>
          <h2>KronDocs — Document Intelligence</h2>
          <p>
            Plataforma institucional de conocimiento documental con recuperación
            híbrida, citas verificables y control de versiones.
          </p>
        </div>
        <FileCheck2 size={18} aria-hidden="true" />
      </div>
      <div className="settings-kv-list">
        <div className="settings-kv-item">
          <span>Edición</span>
          <strong>KronDocs · Document Intelligence</strong>
        </div>
        <div className="settings-kv-item">
          <span>Motor documental</span>
          <strong>Conversión local + búsqueda híbrida con citas</strong>
        </div>
        <div className="settings-kv-item">
          <span>Soporte interno</span>
          <strong>Contacta al administrador de tu organización</strong>
        </div>
      </div>
    </section>
  );
}

function WorkspaceBrandingSection() {
  const { branding, updateBranding, resetBranding } = useUiPreferences();
  const [draft, setDraft] = useState<WorkspaceBranding>(branding);
  const [savedMessage, setSavedMessage] = useState("");

  useEffect(() => {
    setDraft(branding);
  }, [branding]);

  function handlePromptChange(
    index: number,
    field: "title" | "prompt",
    value: string,
  ) {
    setDraft((current) => ({
      ...current,
      quickPrompts: current.quickPrompts.map((item, idx) =>
        idx === index ? { ...item, [field]: value } : item,
      ),
    }));
  }

  function handleSave(event: FormEvent) {
    event.preventDefault();
    updateBranding(draft);
    setSavedMessage(
      "Personalización del espacio guardada para esta organización.",
    );
    window.setTimeout(() => setSavedMessage(""), 3000);
  }

  function handleReset() {
    resetBranding();
    setDraft(buildDefaultWorkspaceBranding());
    setSavedMessage("Valores predeterminados de KronDocs restablecidos.");
    window.setTimeout(() => setSavedMessage(""), 3000);
  }

  return (
    <form
      onSubmit={handleSave}
      className="settings-center-body"
      aria-label="Personalización del espacio de trabajo"
    >
      <section className="settings-card">
        <div className="settings-card-header">
          <div>
            <h2>Identidad visible del espacio</h2>
            <p>
              Estos textos se almacenan por organización y se reflejan en el
              saludo del chat y el pie del compositor. Si se dejan vacíos, se
              mantienen los valores estándar de KronDocs.
            </p>
          </div>
        </div>

        <div className="settings-grid-2">
          <div className="settings-field">
            <label htmlFor="workspace-brand-name">
              Nombre visible del espacio
            </label>
            <input
              id="workspace-brand-name"
              type="text"
              maxLength={80}
              value={draft.workspaceName}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  workspaceName: event.target.value,
                }))
              }
              placeholder="Ej. Centro Documental Corporativo"
            />
          </div>

          <div className="settings-field">
            <label htmlFor="workspace-brand-subtitle">
              Subtítulo de bienvenida en el chat
            </label>
            <input
              id="workspace-brand-subtitle"
              type="text"
              maxLength={140}
              value={draft.workspaceSubtitle}
              onChange={(event) =>
                setDraft((current) => ({
                  ...current,
                  workspaceSubtitle: event.target.value,
                }))
              }
              placeholder="Pregunta sobre tus documentos vigentes con citas verificables."
            />
          </div>
        </div>

        <div className="settings-field">
          <label htmlFor="workspace-brand-disclaimer">
            Aviso de confidencialidad en el pie del chat
          </label>
          <textarea
            id="workspace-brand-disclaimer"
            maxLength={240}
            value={draft.chatDisclaimer}
            onChange={(event) =>
              setDraft((current) => ({
                ...current,
                chatDisclaimer: event.target.value,
              }))
            }
          />
        </div>
      </section>

      <section className="settings-card">
        <div className="settings-card-header">
          <div>
            <h2>Cápsulas de inicio rápido del chat (4 sugerencias)</h2>
            <p>
              Adapta los botones rápidos que ven los usuarios al abrir un chat
              nuevo.
            </p>
          </div>
        </div>

        <div className="settings-grid-2">
          {draft.quickPrompts.map((item, index) => (
            <div key={item.id} className="settings-kv-item">
              <span>Sugerencia {index + 1}</span>
              <div className="settings-field" style={{ marginTop: 6 }}>
                <label htmlFor={`quick-prompt-title-${index}`}>
                  Etiqueta corta
                </label>
                <input
                  id={`quick-prompt-title-${index}`}
                  type="text"
                  maxLength={60}
                  value={item.title}
                  onChange={(event) =>
                    handlePromptChange(index, "title", event.target.value)
                  }
                />
              </div>
              <div className="settings-field" style={{ marginTop: 8 }}>
                <label htmlFor={`quick-prompt-text-${index}`}>
                  Consulta sugerida
                </label>
                <textarea
                  id={`quick-prompt-text-${index}`}
                  maxLength={260}
                  value={item.prompt}
                  onChange={(event) =>
                    handlePromptChange(index, "prompt", event.target.value)
                  }
                />
              </div>
            </div>
          ))}
        </div>

        {savedMessage && (
          <p className="inline-success" role="status">
            {savedMessage}
          </p>
        )}

        <div className="settings-actions-row">
          <button type="submit" className="btn-primary">
            <Check size={15} aria-hidden="true" />
            <span>Guardar personalización</span>
          </button>
          <button type="button" className="btn-secondary" onClick={handleReset}>
            <RotateCcw size={15} aria-hidden="true" />
            <span>Restablecer valores por defecto</span>
          </button>
        </div>
      </section>
    </form>
  );
}
