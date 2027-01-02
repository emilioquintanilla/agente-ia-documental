import { useAuthContext } from "@/app/providers/AuthProvider.tsx";
import { useTheme } from "@/app/providers/ThemeProvider.tsx";
import { useUiCapabilities } from "@/app/providers/UiCapabilitiesProvider.tsx";
import { useUiPreferences } from "@/app/providers/UiPreferencesProvider.tsx";
import { appRoutes } from "@/app/router/routes.ts";
import type { Navigate } from "@/app/router/useAppRouter.ts";
import { usePrivateAvatar } from "@/features/profile/hooks/usePrivateAvatar.ts";
import { FloatingPortal } from "@/shared/components/FloatingPortal/FloatingPortal.tsx";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery.ts";
import { resolveUserDisplayIdentity } from "@/shared/utils/userDisplayName.ts";
import {
  ArrowLeft,
  BookOpenCheck,
  Building2,
  ChevronUp,
  Cpu,
  Database,
  Eye,
  EyeOff,
  FileClock,
  Info,
  KeyRound,
  Keyboard,
  LogOut,
  Menu,
  Monitor,
  Moon,
  Palette,
  Plug,
  Search,
  Shield,
  ShieldCheck,
  Sliders,
  Sparkles,
  Sun,
  User,
  Users,
  X,
  type IconComponent,
} from "@/shared/components/Icon";
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";
import "./SettingsCenterLayout.css";

export type SettingsSectionId =
  | "profile"
  | "permissions"
  | "security"
  | "appearance"
  | "assistant"
  | "shortcuts"
  | "privacy"
  | "usage"
  | "history"
  | "guide"
  | "about"
  | "organization"
  | "users"
  | "ai"
  | "connectors"
  | "audit"
  | "workspace";

interface SettingsNavItem {
  id: SettingsSectionId;
  route: string;
  label: string;
  keywords: string;
  icon: IconComponent;
  adminOnly?: boolean;
}

interface SettingsNavGroup {
  id: string;
  label: string;
  items: SettingsNavItem[];
}

export function SettingsCenterLayout({
  activeSection,
  title,
  subtitle,
  onNavigate,
  children,
}: PropsWithChildren<{
  activeSection: SettingsSectionId;
  title: string;
  subtitle?: string;
  onNavigate: Navigate;
}>) {
  const { currentUser, profile, profileClient, logout } = useAuthContext();
  const { preference, setPreference } = useTheme();
  const capabilities = useUiCapabilities();
  const { branding } = useUiPreferences();
  const avatar = usePrivateAvatar(profileClient, profile?.profile_picture_url);
  const isMobileSettings = useMediaQuery("(max-width: 900px)");
  const [searchQuery, setSearchQuery] = useState("");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const accountTriggerRef = useRef<HTMLButtonElement>(null);
  const inlineAccountMenuRef = useRef<HTMLDivElement>(null);

  const isAdminOnlySection =
    activeSection === "organization" ||
    activeSection === "users" ||
    activeSection === "audit" ||
    activeSection === "workspace" ||
    activeSection === "ai";

  const hasAccessToSection = useMemo(() => {
    if (activeSection === "connectors") {
      return capabilities.canUseIntegrations;
    }
    if (!isAdminOnlySection) return true;
    if (!capabilities.showAdminSection) return false;
    if (activeSection === "ai") return capabilities.canManageAiSettings;
    return capabilities.canAdmin;
  }, [activeSection, capabilities, isAdminOnlySection]);

  useEffect(() => {
    if (!hasAccessToSection) {
      onNavigate(appRoutes.profile, true);
    }
  }, [hasAccessToSection, onNavigate]);

  const groups = useMemo<SettingsNavGroup[]>(() => {
    const baseGroups: SettingsNavGroup[] = [
      {
        id: "account",
        label: "Mi cuenta",
        items: [
          {
            id: "profile",
            route: appRoutes.profile,
            label: "Perfil institucional",
            keywords: "nombre correo avatar cuenta area organizacion",
            icon: User,
          },
          {
            id: "permissions",
            route: appRoutes.settingsPermissions,
            label: "Mis permisos y alcance",
            keywords: "rol capacidades accesos permisos lectura edicion",
            icon: KeyRound,
          },
          {
            id: "security",
            route: appRoutes.settingsSecurity,
            label: "Seguridad y sesión",
            keywords: "contrasena clave password sesion cerrar",
            icon: Shield,
          },
        ],
      },
      {
        id: "app",
        label: "Aplicación",
        items: [
          {
            id: "appearance",
            route: appRoutes.settingsAppearance,
            label: "Apariencia y lectura",
            keywords: "tema oscuro claro sistema densidad tamano fuente texto",
            icon: Palette,
          },
          {
            id: "assistant",
            route: appRoutes.settingsAssistant,
            label: "Personalización del asistente",
            keywords: "saludo alias nombre sugerencias inicio chat",
            icon: Sparkles,
          },
          {
            id: "shortcuts",
            route: appRoutes.settingsShortcuts,
            label: "Notificaciones y atajos",
            keywords: "teclado ctrl campana avisos alertas",
            icon: Keyboard,
          },
          ...(!capabilities.showAdminSection && capabilities.canUseIntegrations
            ? [
                {
                  id: "connectors" as const,
                  route: appRoutes.applications,
                  label: "Conectores e importación",
                  keywords: "google drive markdown zip importar sincronizar",
                  icon: Plug,
                },
              ]
            : []),
        ],
      },
      {
        id: "data",
        label: "Datos y privacidad",
        items: [
          {
            id: "privacy",
            route: appRoutes.settingsPrivacy,
            label: "Privacidad y soberanía",
            keywords: "confianza local citas privacidad aislamiento documentos",
            icon: ShieldCheck,
          },
          {
            id: "usage",
            route: appRoutes.settingsUsage,
            label: "Uso y capacidad del espacio",
            keywords:
              "documentos vigentes borradores obsoletos formatos limite",
            icon: Database,
          },
          {
            id: "history",
            route: appRoutes.settingsHistory,
            label: "Historial y datos",
            keywords: "conversaciones recientes chats limpiar eliminar",
            icon: FileClock,
          },
        ],
      },
      {
        id: "help",
        label: "Ayuda y transparencia",
        items: [
          {
            id: "guide",
            route: appRoutes.settingsGuide,
            label: "Guía rápida de uso",
            keywords: "ayuda manual citas versiones vigente borrador obsoleto",
            icon: BookOpenCheck,
          },
          {
            id: "about",
            route: appRoutes.settingsAbout,
            label: "Acerca de KronDocs",
            keywords: "version soporte plataforma informacion",
            icon: Info,
          },
        ],
      },
    ];

    if (capabilities.showAdminSection) {
      const adminItems: SettingsNavItem[] = [];
      if (capabilities.canAdmin) {
        adminItems.push(
          {
            id: "organization",
            route: appRoutes.admin,
            label: "Organización y áreas",
            keywords: "empresa tenant areas departamentos estructura",
            icon: Building2,
            adminOnly: true,
          },
          {
            id: "users",
            route: appRoutes.adminUsers,
            label: "Usuarios, grupos y roles",
            keywords:
              "usuarios cuentas grupos permisos plantillas lector editor",
            icon: Users,
            adminOnly: true,
          },
        );
      }
      if (capabilities.canManageAiSettings) {
        adminItems.push({
          id: "ai",
          route: appRoutes.settingsAi,
          label: "Motor IA y conversión",
          keywords: "groq modelo ocr mineru pdf office conversion",
          icon: Cpu,
          adminOnly: true,
        });
      }
      if (capabilities.canUseIntegrations) {
        adminItems.push({
          id: "connectors",
          route: appRoutes.applications,
          label: "Conectores e importación",
          keywords: "google drive markdown zip lote importar",
          icon: Plug,
          adminOnly: true,
        });
      }
      if (capabilities.canAdmin) {
        adminItems.push(
          {
            id: "audit",
            route: appRoutes.auditLogs,
            label: "Auditoría de seguridad",
            keywords: "logs eventos trazabilidad csv acciones registros",
            icon: ShieldCheck,
            adminOnly: true,
          },
          {
            id: "workspace",
            route: appRoutes.settingsWorkspace,
            label: "Personalización del espacio",
            keywords:
              "branding nombre subtitulo aviso confidencialidad prompts sugerencias",
            icon: Sliders,
            adminOnly: true,
          },
        );
      }

      if (adminItems.length > 0) {
        baseGroups.push({
          id: "admin",
          label: "Administración",
          items: adminItems,
        });
      }
    }

    return baseGroups;
  }, [capabilities]);

  const filteredGroups = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return groups;
    return groups
      .map((group) => ({
        ...group,
        items: group.items.filter((item) =>
          `${item.label} ${item.keywords} ${group.label}`
            .toLowerCase()
            .includes(query),
        ),
      }))
      .filter((group) => group.items.length > 0);
  }, [groups, searchQuery]);

  const {
    shortName: displayName,
    fullName,
    initials,
  } = useMemo(
    () => resolveUserDisplayIdentity(currentUser, profile),
    [currentUser, profile],
  );
  const emailLabel = profile?.email || currentUser?.email || "Sin correo";
  const activeTenantName =
    branding.workspaceName.trim() ||
    currentUser?.tenantMemberships?.find(
      (membership) => membership.tenant_id === currentUser.activeTenantId,
    )?.tenant_name ||
    "Espacio principal";

  useEffect(() => {
    if (isMobileSettings && accountMenuOpen) {
      requestAnimationFrame(() => {
        inlineAccountMenuRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
        });
      });
    }
  }, [isMobileSettings, accountMenuOpen]);

  function handleSelectSection(route: string) {
    setMobileMenuOpen(false);
    onNavigate(route);
  }

  function handleBackToApp() {
    onNavigate(capabilities.canUseChat ? appRoutes.chat : appRoutes.documents);
  }

  if (!hasAccessToSection) return null;

  const accountMenuContent = (
    <>
      <div className="profile-menu-header">
        <div className="profile-menu-identity">
          <strong title={fullName}>{displayName}</strong>
          <span title={emailLabel}>{emailLabel}</span>
          <span className="profile-menu-tenant">
            <Building2 size={11} aria-hidden="true" />
            <span>{activeTenantName}</span>
          </span>
        </div>
        <span
          className={`role-badge role-badge--${capabilities.effectiveRoleLabel.toLowerCase()}`}
        >
          {capabilities.effectiveRoleLabel}
        </span>
      </div>

      <div className="profile-menu-section">
        <span className="profile-menu-section-label">Apariencia</span>
        <div
          className="profile-theme-group"
          role="group"
          aria-label="Tema de apariencia"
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
              className={`profile-theme-option ${preference === option.id ? "active" : ""}`.trim()}
              aria-pressed={preference === option.id}
              onClick={() => setPreference(option.id)}
            >
              <option.icon size={13} aria-hidden="true" />
              <span>{option.label}</span>
            </button>
          ))}
        </div>
      </div>

      {capabilities.canSimulateUserView && (
        <>
          <div className="profile-menu-divider" />
          <button
            type="button"
            className={`profile-menu-item ${capabilities.simulatingUserView ? "is-active-toggle" : ""}`.trim()}
            aria-pressed={capabilities.simulatingUserView}
            onClick={() => {
              capabilities.toggleSimulatingUserView();
              setAccountMenuOpen(false);
              if (isMobileSettings) setMobileMenuOpen(false);
            }}
          >
            {capabilities.simulatingUserView ? (
              <EyeOff size={15} aria-hidden="true" />
            ) : (
              <Eye size={15} aria-hidden="true" />
            )}
            <span>
              {capabilities.simulatingUserView
                ? "Volver a vista administrador"
                : "Simular vista de usuario"}
            </span>
          </button>
        </>
      )}

      <div className="profile-menu-divider" />

      <button
        type="button"
        className="profile-menu-item danger"
        onClick={() => {
          setAccountMenuOpen(false);
          if (isMobileSettings) setMobileMenuOpen(false);
          logout();
        }}
      >
        <LogOut size={15} aria-hidden="true" />
        <span>Cerrar sesión</span>
      </button>
    </>
  );

  const navContent = (
    <>
      <div className="settings-nav-top">
        <button
          type="button"
          className="settings-back-btn"
          onClick={handleBackToApp}
        >
          <ArrowLeft size={16} aria-hidden="true" />
          <span>Volver a la aplicación</span>
        </button>

        <div className="settings-workspace-chip" title={activeTenantName}>
          <Building2 size={13} aria-hidden="true" />
          <span>{activeTenantName}</span>
        </div>

        <label className="settings-search-box">
          <Search size={14} aria-hidden="true" />
          <input
            type="search"
            value={searchQuery}
            onChange={(event) => setSearchQuery(event.target.value)}
            placeholder="Buscar ajuste…"
            aria-label="Buscar sección de ajustes"
          />
          {searchQuery && (
            <button
              type="button"
              className="settings-search-clear"
              onClick={() => setSearchQuery("")}
              aria-label="Limpiar búsqueda de ajustes"
            >
              <X size={13} aria-hidden="true" />
            </button>
          )}
        </label>
      </div>

      <nav className="settings-nav-groups" aria-label="Secciones de ajustes">
        {filteredGroups.length === 0 ? (
          <p className="settings-nav-empty">
            No encontramos secciones para «{searchQuery}».
          </p>
        ) : (
          filteredGroups.map((group) => (
            <div key={group.id} className="settings-nav-group">
              <div className="settings-nav-group-label">{group.label}</div>
              {group.items.map((item) => {
                const isActive = item.id === activeSection;
                return (
                  <button
                    key={item.id}
                    type="button"
                    aria-current={isActive ? "page" : undefined}
                    className={`settings-nav-item ${isActive ? "active" : ""}`.trim()}
                    onClick={() => handleSelectSection(item.route)}
                  >
                    <item.icon
                      size={16}
                      weight={isActive ? "duotone" : "regular"}
                      aria-hidden={true}
                    />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))
        )}
      </nav>

      <div
        className="settings-nav-footer"
        onKeyDown={(event) => {
          if (isMobileSettings && accountMenuOpen && event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            setAccountMenuOpen(false);
            accountTriggerRef.current?.focus();
          }
        }}
      >
        {isMobileSettings && accountMenuOpen && (
          <div
            ref={inlineAccountMenuRef}
            id="settings-account-actions"
            role="region"
            aria-label="Acciones de cuenta"
            className="sidebar-profile-menu sidebar-profile-menu--inline"
          >
            {accountMenuContent}
          </div>
        )}

        <button
          ref={accountTriggerRef}
          type="button"
          className="sidebar-account interactive settings-account-trigger"
          aria-expanded={accountMenuOpen}
          aria-controls="settings-account-actions"
          onClick={() => setAccountMenuOpen((current) => !current)}
          title={`${fullName} · ${capabilities.effectiveRoleLabel}`}
        >
          {avatar.src ? (
            <div
              className="account-avatar"
              style={{ padding: 0, overflow: "hidden" }}
            >
              <img
                src={avatar.src}
                alt="Avatar"
                style={{ width: "100%", height: "100%", objectFit: "cover" }}
                onError={avatar.onError}
              />
            </div>
          ) : (
            <div className="account-avatar">{initials}</div>
          )}
          <div className="account-copy">
            <strong>{displayName}</strong>
            <span
              className={`role-badge role-badge--${capabilities.effectiveRoleLabel.toLowerCase()}`}
            >
              {capabilities.effectiveRoleLabel}
            </span>
          </div>
          {isMobileSettings && (
            <ChevronUp
              size={15}
              className={`sidebar-account-chevron ${accountMenuOpen ? "is-open" : ""}`.trim()}
              aria-hidden="true"
            />
          )}
        </button>

        {!isMobileSettings && (
          <FloatingPortal
            open={accountMenuOpen}
            anchorRef={accountTriggerRef}
            onClose={() => setAccountMenuOpen(false)}
            placement="top-start"
            offset={10}
            id="settings-account-actions"
            role="dialog"
            ariaLabel="Acciones de cuenta"
            zIndexLayer="popover"
            className="sidebar-profile-menu"
          >
            {accountMenuContent}
          </FloatingPortal>
        )}
      </div>
    </>
  );

  return (
    <div className="settings-center-shell">
      <a className="skip-link" href="#main-content">
        Saltar al contenido
      </a>

      <div
        className="settings-mobile-bar"
        role="region"
        aria-label="Navegación móvil de ajustes"
      >
        <button
          type="button"
          className="settings-mobile-menu-btn"
          onClick={() => setMobileMenuOpen((open) => !open)}
          aria-expanded={mobileMenuOpen}
          aria-label={
            mobileMenuOpen ? "Cerrar menú de ajustes" : "Abrir menú de ajustes"
          }
        >
          {mobileMenuOpen ? (
            <X size={18} aria-hidden="true" />
          ) : (
            <Menu size={18} aria-hidden="true" />
          )}
          <span>Ajustes</span>
        </button>
        <span className="settings-mobile-title">{title}</span>
        <button
          type="button"
          className="settings-mobile-back-btn"
          onClick={handleBackToApp}
          aria-label="Volver a la aplicación"
        >
          <ArrowLeft size={16} aria-hidden="true" />
        </button>
      </div>

      <aside
        className={`settings-center-aside ${mobileMenuOpen ? "is-mobile-open" : ""}`.trim()}
        aria-label="Menú del centro de ajustes"
      >
        {navContent}
      </aside>

      {mobileMenuOpen && (
        <div
          className="settings-mobile-backdrop"
          aria-hidden="true"
          onClick={() => setMobileMenuOpen(false)}
        />
      )}

      <main id="main-content" tabIndex={-1} className="settings-center-main">
        <div className="settings-center-content">
          <header className="settings-center-header">
            <h1>{title}</h1>
            {subtitle && <p>{subtitle}</p>}
          </header>
          <div className="settings-center-body">{children}</div>
        </div>
      </main>
    </div>
  );
}
