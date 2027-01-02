import { useAuthContext } from "@/app/providers/AuthProvider.tsx";
import { useConversationsContext } from "@/app/providers/ConversationsProvider.tsx";
import { useTheme } from "@/app/providers/ThemeProvider.tsx";
import { useUiCapabilities } from "@/app/providers/UiCapabilitiesProvider.tsx";
import { useUiPreferences } from "@/app/providers/UiPreferencesProvider.tsx";
import { appRoutes } from "@/app/router/routes.ts";
import type { Navigate } from "@/app/router/useAppRouter.ts";
import type { AuthUser } from "@/entities/auth/model/types.ts";
import type { Conversation } from "@/entities/conversation/model/types.ts";
import { groupConversationsByDate } from "@/features/conversations/lib/groupConversations.ts";
import { usePrivateAvatar } from "@/features/profile/hooks/usePrivateAvatar.ts";
import { Brand } from "@/shared/components/Brand/Brand.tsx";
import { FloatingPortal } from "@/shared/components/FloatingPortal/FloatingPortal.tsx";
import { IconButton } from "@/shared/components/IconButton/IconButton.tsx";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery.ts";
import {
  SIDEBAR_MAX_WIDTH,
  SIDEBAR_MIN_WIDTH,
  useSidebarResize,
} from "@/shared/hooks/useSidebarWidth.ts";
import { resolveUserDisplayIdentity } from "@/shared/utils/userDisplayName.ts";
import { NotificationsBell } from "@/widgets/NotificationsBell/NotificationsBell.tsx";
import {
  BookOpenCheck,
  Building2,
  Check,
  ChevronUp,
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
  Pencil,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
  X,
} from "@/shared/components/Icon";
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
  const isMobile = useMediaQuery("(max-width: 767px)");
  const sidebarResize = useSidebarResize();
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [conversationSearch, setConversationSearch] = useState("");
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const profileTriggerRef = useRef<HTMLButtonElement>(null);
  const inlineProfileMenuRef = useRef<HTMLDivElement>(null);
  const { preference, setPreference } = useTheme();
  const { profile, profileClient, currentUser } = useAuthContext();
  const { branding } = useUiPreferences();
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
  const handleRenameConversation = conversationsContext?.renameConversation;

  const allConversations = useMemo(
    () => conversations ?? conversationsContext?.conversations ?? [],
    [conversations, conversationsContext?.conversations],
  );

  const groupedRecents = useMemo(() => {
    const query = conversationSearch.trim().toLowerCase();
    const filtered = query
      ? allConversations.filter((c) => c.title.toLowerCase().includes(query))
      : allConversations;
    return groupConversationsByDate(filtered);
  }, [allConversations, conversationSearch]);

  useEffect(() => {
    if (isMobile && profileMenuOpen) {
      requestAnimationFrame(() => {
        inlineProfileMenuRef.current?.scrollIntoView({
          behavior: "smooth",
          block: "nearest",
        });
      });
    }
  }, [isMobile, profileMenuOpen]);

  function navigate(route: string) {
    onNavigate?.(route);
    if (window.matchMedia("(max-width: 767px)").matches) onClose();
  }

  const {
    shortName: displayName,
    fullName,
    initials,
  } = useMemo(() => resolveUserDisplayIdentity(user, profile), [user, profile]);

  const emailLabel = profile?.email || user?.email || "Sin correo";
  const activeTenantName =
    branding.workspaceName.trim() ||
    currentUser?.tenantMemberships?.find(
      (membership) => membership.tenant_id === currentUser.activeTenantId,
    )?.tenant_name ||
    "Espacio principal";

  const dailyNavItems = [
    { route: appRoutes.documents, label: "Documentos", icon: FileSearch },
    ...(capabilities.canUseChat
      ? [{ route: appRoutes.studio, label: "Studio", icon: Sparkles }]
      : []),
  ];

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

  const profileMenuContent = (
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
        <Settings size={15} aria-hidden="true" />
        <span>Ajustes</span>
      </button>

      {capabilities.showAdminSection && (
        <button
          type="button"
          className="profile-menu-item"
          onClick={() => {
            setProfileMenuOpen(false);
            navigate(
              capabilities.canAdmin ? appRoutes.admin : appRoutes.settingsAi,
            );
          }}
        >
          <ShieldCheck size={15} aria-hidden="true" />
          <span>Consola de Administración</span>
        </button>
      )}

      <button
        type="button"
        className="profile-menu-item"
        onClick={() => {
          setProfileMenuOpen(false);
          if (isMobile) onClose();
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
          navigate(appRoutes.settingsGuide);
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
              if (isMobile) onClose();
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
          if (isMobile) onClose();
          onLogout?.();
        }}
      >
        <LogOut size={15} aria-hidden="true" />
        <span>Cerrar sesión</span>
      </button>
    </>
  );

  return (
    <aside
      aria-label="Barra lateral"
      className={`sidebar blandskron-sidebar ${collapsed ? "collapsed" : ""}`}
    >
      <div className="sidebar-top">
        {collapsed ? (
          <button
            type="button"
            className="sidebar-collapsed-brand-btn"
            onClick={onOpen}
            aria-label="Abrir barra lateral"
            title="Abrir barra lateral"
          >
            <span className="sidebar-collapsed-brand-logo" aria-hidden="true">
              <Brand variant="isotipo" />
            </span>
            <span className="sidebar-collapsed-brand-expand" aria-hidden="true">
              <PanelLeftOpen size={19} />
            </span>
          </button>
        ) : (
          <>
            <Brand variant="compact" />
            <IconButton onClick={onClose} aria-label="Cerrar menú">
              <PanelLeftClose size={19} />
            </IconButton>
          </>
        )}
      </div>

      <div className="sidebar-primary-actions">
        <button
          type="button"
          className="sidebar-quick-search"
          onClick={() => {
            if (isMobile) onClose();
            window.dispatchEvent(
              new CustomEvent("krondocs:open-command-palette"),
            );
          }}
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
            <item.icon
              size={17}
              weight={activeRoute === item.route ? "duotone" : "regular"}
              aria-hidden="true"
            />
            <span>{item.label}</span>
          </button>
        ))}

        <NotificationsBell
          variant="sidebar"
          collapsed={collapsed}
          onNavigate={navigate}
          onBeforeOpenMobile={onClose}
        />
      </nav>

      <div className="history-label">Recientes</div>
      {!collapsed && allConversations.length >= 2 && (
        <div style={{ padding: "0 10px 6px" }}>
          <input
            type="search"
            value={conversationSearch}
            onChange={(event) => setConversationSearch(event.target.value)}
            placeholder="Filtrar chats…"
            aria-label="Filtrar conversaciones recientes"
            style={{
              width: "100%",
              padding: "5px 9px",
              fontSize: "0.78rem",
              borderRadius: "var(--radius-sm)",
              border: "1px solid var(--border)",
              background: "var(--surface)",
              color: "var(--foreground)",
            }}
          />
        </div>
      )}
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
              const isRenaming = renamingId === conversation.id;
              return (
                <div
                  className={`history-row ${isActive ? "active" : ""}`.trim()}
                  key={conversation.id}
                >
                  {isRenaming ? (
                    <form
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 4,
                        flex: 1,
                        padding: "2px 4px",
                      }}
                      onSubmit={(event) => {
                        event.preventDefault();
                        if (renameDraft.trim()) {
                          void handleRenameConversation?.(
                            conversation.id,
                            renameDraft.trim(),
                          );
                        }
                        setRenamingId(null);
                      }}
                    >
                      <input
                        type="text"
                        value={renameDraft}
                        maxLength={120}
                        aria-label="Nuevo nombre de conversación"
                        autoFocus
                        onChange={(event) => setRenameDraft(event.target.value)}
                        onKeyDown={(event) => {
                          if (event.key === "Escape") setRenamingId(null);
                        }}
                        style={{
                          flex: 1,
                          minWidth: 0,
                          padding: "3px 6px",
                          fontSize: "0.8rem",
                          borderRadius: "var(--radius-sm)",
                          border: "1px solid var(--border)",
                          background: "var(--surface)",
                          color: "var(--foreground)",
                        }}
                      />
                      <button
                        type="submit"
                        className="delete-chat confirm"
                        aria-label="Guardar nombre"
                        title="Guardar"
                      >
                        <Check size={14} />
                      </button>
                      <button
                        type="button"
                        className="delete-chat cancel"
                        onClick={() => setRenamingId(null)}
                        aria-label="Cancelar renombrado"
                        title="Cancelar"
                      >
                        <X size={14} />
                      </button>
                    </form>
                  ) : (
                    <>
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
                            if (event.key === "Escape")
                              setConfirmDeleteId(null);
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
                        <>
                          {handleRenameConversation && (
                            <button
                              className="delete-chat"
                              type="button"
                              onClick={() => {
                                setConfirmDeleteId(null);
                                setRenamingId(conversation.id);
                                setRenameDraft(conversation.title);
                              }}
                              aria-label={`Renombrar chat ${conversation.title}`}
                              title="Renombrar conversación"
                            >
                              <Pencil size={13} />
                            </button>
                          )}
                          <button
                            className="delete-chat"
                            type="button"
                            onClick={() => setConfirmDeleteId(conversation.id)}
                            aria-label={`Eliminar chat ${conversation.title}`}
                            title="Eliminar conversación"
                          >
                            <Trash2 size={14} />
                          </button>
                        </>
                      )}
                    </>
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
          onKeyDown={(event) => {
            if (isMobile && profileMenuOpen && event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              setProfileMenuOpen(false);
              profileTriggerRef.current?.focus();
            }
          }}
        >
          {isMobile && profileMenuOpen && (
            <div
              ref={inlineProfileMenuRef}
              id="account-actions"
              role="region"
              aria-label="Menú de cuenta y preferencias"
              className="sidebar-profile-menu sidebar-profile-menu--inline"
            >
              {profileMenuContent}
            </div>
          )}

          <button
            ref={profileTriggerRef}
            aria-expanded={profileMenuOpen}
            aria-controls="account-actions"
            className={`sidebar-account interactive ${activeRoute === appRoutes.profile ? "active" : ""}`}
            onClick={() => setProfileMenuOpen((current) => !current)}
            title={`${fullName} · ${capabilities.effectiveRoleLabel}`}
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
            {isMobile && !collapsed && (
              <ChevronUp
                size={15}
                className={`sidebar-account-chevron ${profileMenuOpen ? "is-open" : ""}`.trim()}
                aria-hidden="true"
              />
            )}
          </button>

          {!isMobile && (
            <FloatingPortal
              open={profileMenuOpen}
              anchorRef={profileTriggerRef}
              onClose={() => setProfileMenuOpen(false)}
              placement={collapsed ? "right-end" : "top-start"}
              offset={10}
              id="account-actions"
              role="dialog"
              ariaLabel="Menú de cuenta y preferencias"
              zIndexLayer="popover"
              className="sidebar-profile-menu"
            >
              {profileMenuContent}
            </FloatingPortal>
          )}
        </div>
      </div>

      {sidebarResize?.resizable && !collapsed && (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Redimensionar barra lateral"
          aria-valuemin={SIDEBAR_MIN_WIDTH}
          aria-valuemax={SIDEBAR_MAX_WIDTH}
          aria-valuenow={sidebarResize.width}
          tabIndex={0}
          className={`sidebar-resize-handle ${sidebarResize.isResizing ? "is-resizing" : ""}`.trim()}
          title="Arrastra para ajustar el ancho · Doble clic para restablecer"
          onPointerDown={sidebarResize.startResize}
          onDoubleClick={sidebarResize.resetWidth}
          onKeyDown={sidebarResize.handleResizeKeyDown}
        />
      )}
    </aside>
  );
}
