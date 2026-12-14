import { useAuthContext } from "@/app/providers/AuthProvider.tsx";
import { useConversationsContext } from "@/app/providers/ConversationsProvider.tsx";
import { useTheme } from "@/app/providers/ThemeProvider.tsx";
import { useUiCapabilities } from "@/app/providers/UiCapabilitiesProvider.tsx";
import { appRoutes } from "@/app/router/routes.ts";
import type { Navigate } from "@/app/router/useAppRouter.ts";
import type { AuthUser } from "@/entities/auth/model/types.ts";
import type { Conversation } from "@/entities/conversation/model/types.ts";
import { groupConversationsByDate } from "@/features/conversations/lib/groupConversations.ts";
import { usePrivateAvatar } from "@/features/profile/hooks/usePrivateAvatar.ts";
import { Brand } from "@/shared/components/Brand/Brand.tsx";
import { IconButton } from "@/shared/components/IconButton/IconButton.tsx";
import {
  AppWindow,
  BookOpenCheck,
  Building2,
  Check,
  Cpu,
  Eye,
  EyeOff,
  FileSearch,
  Keyboard,
  LogOut,
  MessageSquare,
  Monitor,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings2,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";

interface SidebarProps {
  activeConversation?: Conversation;
  activeRoute?: string;
  collapsed?: boolean;
  conversations?: Conversation[];
  onClose: () => void;
  onOpen: () => void;
  onCreateConversation?: () => void;
  onDeleteConversation?: (id: string) => void;
  onLogout?: () => void;
  onNavigate?: Navigate;
  onSelectConversation?: (id: string) => void;
  user: AuthUser | null;
}

export function Sidebar({
  activeConversation,
  activeRoute = appRoutes.chat,
  collapsed = false,
  conversations,
  onClose,
  onCreateConversation,
  onDeleteConversation,
  onLogout,
  onNavigate,
  onOpen,
  onSelectConversation,
  user,
}: SidebarProps) {
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const profileMenuRef = useRef<HTMLDivElement>(null);
  const { preference, setPreference } = useTheme();
  const { profile, profileClient } = useAuthContext();
  const conversationsContext = useConversationsContext();
  const capabilities = useUiCapabilities();
  const avatar = usePrivateAvatar(profileClient, profile?.profile_picture_url);

  const effectiveActiveConversation =
    activeConversation ?? conversationsContext?.activeConversation;
  const handleCreateConversation =
    onCreateConversation ?? conversationsContext?.createNewConversation;
  const handleSelectConversation =
    onSelectConversation ?? conversationsContext?.setActiveId;
  const handleDeleteConversation =
    onDeleteConversation ?? conversationsContext?.deleteConversation;

  const groupedRecents = useMemo(
    () =>
      groupConversationsByDate(
        conversations ?? conversationsContext?.conversations ?? [],
      ),
    [conversations, conversationsContext?.conversations],
  );

  function navigate(route: string) {
    onNavigate?.(route);
    if (window.matchMedia("(max-width: 767px)").matches) onClose();
  }

  const displayName =
    (typeof profile?.additional_info?.full_name === "string" &&
      profile.additional_info.full_name.trim()) ||
    user?.displayName ||
    user?.username ||
    "Usuario";
  const emailLabel = profile?.email || user?.email || "Sin correo";
  const initials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();

  const dailyNavItems = [
    { route: appRoutes.documents, label: "Documentos", icon: FileSearch },
    ...(capabilities.canUseChat
      ? [{ route: appRoutes.studio, label: "Studio", icon: Sparkles }]
      : []),
    ...(capabilities.canUseIntegrations
      ? [
          {
            route: appRoutes.applications,
            label: "Aplicaciones",
            icon: AppWindow,
          },
        ]
      : []),
  ];

  const adminNavItems = [
    ...(capabilities.canAdmin
      ? [
          { route: appRoutes.admin, label: "Organización", icon: Building2 },
          { route: appRoutes.auditLogs, label: "Auditoría", icon: ShieldCheck },
        ]
      : []),
    ...(capabilities.canManageAiSettings
      ? [{ route: appRoutes.settingsAi, label: "Configuración IA", icon: Cpu }]
      : []),
  ];

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (!profileMenuRef.current?.contains(event.target as Node)) {
        setProfileMenuOpen(false);
      }
    }

    if (profileMenuOpen) {
      document.addEventListener("mousedown", handleOutsideClick);
    }

    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [profileMenuOpen]);

  const renderAvatar = () => {
    if (avatar.src) {
      return (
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
      );
    }
    return <div className="account-avatar">{initials}</div>;
  };

  return (
    <aside
      aria-label="Barra lateral"
      className={`sidebar blandskron-sidebar ${collapsed ? "collapsed" : ""}`}
    >
      <div className="sidebar-top">
        <Brand variant={collapsed ? "isotipo" : "compact"} />
        <IconButton
          onClick={collapsed ? onOpen : onClose}
          aria-label={collapsed ? "Abrir menu" : "Cerrar menu"}
        >
          {collapsed ? (
            <PanelLeftOpen size={19} />
          ) : (
            <PanelLeftClose size={19} />
          )}
        </IconButton>
      </div>

      <div className="sidebar-primary-actions">
        <button
          type="button"
          className="sidebar-quick-search"
          onClick={() =>
            window.dispatchEvent(
              new CustomEvent("krondocs:open-command-palette"),
            )
          }
          aria-label={
            collapsed ? "Ir a vista o comando rápido (Ctrl+K)" : undefined
          }
          title="Ir a vista o comando rápido (Ctrl+K)"
        >
          <Search size={15} aria-hidden="true" />
          <span>Buscar vista…</span>
          <kbd aria-hidden="true">Ctrl+K</kbd>
        </button>

        {capabilities.canUseChat && (
          <button
            className="sidebar-nav-item sidebar-new-chat"
            onClick={() => {
              handleCreateConversation?.();
              navigate(appRoutes.chat);
            }}
            title="Nuevo chat"
            type="button"
          >
            <Plus size={18} />
            <span>Nuevo chat</span>
          </button>
        )}
      </div>

      <nav className="sidebar-nav" aria-label="Navegación principal">
        {dailyNavItems.map((item) => (
          <button
            aria-current={activeRoute === item.route ? "page" : undefined}
            className={`sidebar-nav-item ${activeRoute === item.route ? "active" : ""}`.trim()}
            key={`${item.route}-${item.label}`}
            onClick={() => navigate(item.route)}
            title={item.label}
            type="button"
          >
            <item.icon size={17} />
            <span>{item.label}</span>
          </button>
        ))}

        {capabilities.showAdminSection && adminNavItems.length > 0 && (
          <div
            className="sidebar-nav-group"
            role="group"
            aria-label="Administración"
          >
            <span className="sidebar-group-label">Administración</span>
            {adminNavItems.map((item) => (
              <button
                aria-current={activeRoute === item.route ? "page" : undefined}
                className={`sidebar-nav-item ${activeRoute === item.route ? "active" : ""}`.trim()}
                key={`${item.route}-${item.label}`}
                onClick={() => navigate(item.route)}
                title={item.label}
                type="button"
              >
                <item.icon size={17} />
                <span>{item.label}</span>
              </button>
            ))}
          </div>
        )}
      </nav>

      <div className="history-label">Recientes</div>
      <nav
        className="history-list chat-history-list"
        aria-label="Historial de conversaciones"
      >
        {groupedRecents.map((group) => (
          <div className="history-group" key={group.key}>
            <div className="history-group-label">{group.label}</div>
            {group.items.map((conversation) => {
              const isActive =
                activeRoute === appRoutes.chat &&
                conversation.id === effectiveActiveConversation?.id &&
                !effectiveActiveConversation?.isDraft;
              const isConfirming = confirmDeleteId === conversation.id;
              return (
                <div
                  className={`history-row ${isActive ? "active" : ""}`.trim()}
                  key={conversation.id}
                >
                  <button
                    className="history-item"
                    aria-current={isActive ? "true" : undefined}
                    onClick={() => {
                      setConfirmDeleteId(null);
                      handleSelectConversation?.(conversation.id);
                      navigate(appRoutes.chat);
                    }}
                    title={conversation.title}
                    type="button"
                  >
                    <MessageSquare size={15} />
                    <span>{conversation.title}</span>
                  </button>
                  {isConfirming ? (
                    <div
                      className="history-delete-confirm"
                      onKeyDown={(event) => {
                        if (event.key === "Escape") setConfirmDeleteId(null);
                      }}
                    >
                      <button
                        className="delete-chat confirm"
                        type="button"
                        onClick={() => {
                          setConfirmDeleteId(null);
                          handleDeleteConversation?.(conversation.id);
                        }}
                        aria-label={`Confirmar eliminar ${conversation.title}`}
                        title="Confirmar eliminación"
                      >
                        <Check size={14} />
                      </button>
                      <button
                        className="delete-chat cancel"
                        type="button"
                        onClick={() => setConfirmDeleteId(null)}
                        aria-label={`Cancelar eliminar ${conversation.title}`}
                        title="Cancelar"
                      >
                        <X size={14} />
                      </button>
                    </div>
                  ) : (
                    <button
                      className="delete-chat"
                      type="button"
                      onClick={() => setConfirmDeleteId(conversation.id)}
                      aria-label={`Eliminar chat ${conversation.title}`}
                      title="Eliminar conversación"
                    >
                      <Trash2 size={14} />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        ))}
        {groupedRecents.length === 0 && (
          <p className="history-empty">Sin conversaciones todavía.</p>
        )}
      </nav>

      <div className="sidebar-footer-container">
        <div
          className="sidebar-profile-menu-wrap"
          ref={profileMenuRef}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              setProfileMenuOpen(false);
              profileMenuRef.current
                ?.querySelector<HTMLButtonElement>(".sidebar-account")
                ?.focus();
            }
          }}
        >
          {profileMenuOpen && (
            <div
              id="account-actions"
              className="sidebar-profile-menu"
              role="region"
              aria-label="Menú de cuenta y preferencias"
            >
              <div className="profile-menu-header">
                <div className="profile-menu-identity">
                  <strong>{displayName}</strong>
                  <span>{emailLabel}</span>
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

              <div className="profile-menu-divider" />

              <button
                type="button"
                className="profile-menu-item"
                onClick={() => {
                  sessionStorage.setItem("blandskron:profile-tab", "personal");
                  setProfileMenuOpen(false);
                  navigate(appRoutes.profile);
                }}
              >
                <Settings2 size={15} aria-hidden="true" />
                <span>Perfil y ajustes</span>
              </button>

              <button
                type="button"
                className="profile-menu-item"
                onClick={() => {
                  setProfileMenuOpen(false);
                  window.dispatchEvent(
                    new CustomEvent("krondocs:open-shortcuts-modal"),
                  );
                }}
              >
                <Keyboard size={15} aria-hidden="true" />
                <span>Atajos de teclado</span>
                <kbd aria-hidden="true">Ctrl+/</kbd>
              </button>

              <button
                type="button"
                className="profile-menu-item"
                onClick={() => {
                  setProfileMenuOpen(false);
                  window.dispatchEvent(
                    new CustomEvent("krondocs:open-quick-guide"),
                  );
                }}
              >
                <BookOpenCheck size={15} aria-hidden="true" />
                <span>Guía rápida y Confianza</span>
              </button>

              {capabilities.canSimulateUserView && (
                <>
                  <div className="profile-menu-divider" />
                  <button
                    type="button"
                    className={`profile-menu-item ${capabilities.simulatingUserView ? "is-active-toggle" : ""}`.trim()}
                    aria-pressed={capabilities.simulatingUserView}
                    onClick={() => {
                      capabilities.toggleSimulatingUserView();
                      setProfileMenuOpen(false);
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
                  setProfileMenuOpen(false);
                  onLogout?.();
                }}
              >
                <LogOut size={15} aria-hidden="true" />
                <span>Cerrar sesión</span>
              </button>
            </div>
          )}
          <button
            aria-expanded={profileMenuOpen}
            aria-controls="account-actions"
            className={`sidebar-account interactive ${activeRoute === appRoutes.profile ? "active" : ""}`}
            onClick={() => setProfileMenuOpen((current) => !current)}
            title={`${displayName} · ${capabilities.effectiveRoleLabel}`}
            type="button"
          >
            {renderAvatar()}
            <div className="account-copy">
              <strong>{displayName}</strong>
              <span
                className={`role-badge role-badge--${capabilities.effectiveRoleLabel.toLowerCase()}`}
              >
                {capabilities.effectiveRoleLabel}
              </span>
            </div>
          </button>
        </div>
      </div>
    </aside>
  );
}
