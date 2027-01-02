import { IconButton } from "@/shared/components/IconButton/IconButton.tsx";
import { ModalDialog } from "@/shared/components/ModalDialog.tsx";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery.ts";
import {
  SidebarResizeContext,
  useSidebarWidth,
} from "@/shared/hooks/useSidebarWidth.ts";
import { Bell, Menu, Plus } from "@/shared/components/Icon";
import type { CSSProperties, PropsWithChildren, ReactNode } from "react";
import { useEffect, useState } from "react";

export function AppShell({
  sidebarOpen,
  sidebar,
  children,
  onSidebarChange,
  pageTitle = "KronDocs",
  onNavigate,
  canUseChat = true,
  showNotificationBadge = true,
}: PropsWithChildren<{
  sidebarOpen: boolean;
  sidebar: ReactNode;
  onSidebarChange: (open: boolean) => void;
  pageTitle?: string;
  onNavigate?: (route: string) => void;
  canUseChat?: boolean;
  showNotificationBadge?: boolean;
}>) {
  const mobile = useMediaQuery("(max-width: 767px)");
  const sidebarResize = useSidebarWidth(!mobile && sidebarOpen);
  const [unreadCount, setUnreadCount] = useState(0);

  useEffect(() => {
    const main = document.getElementById("main-content");
    main?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    const onUnread = (event: Event) => {
      const detail = (event as CustomEvent<{ count?: number }>).detail;
      setUnreadCount(Number(detail?.count || 0));
    };
    window.addEventListener("krondocs:notifications-unread", onUnread);
    return () =>
      window.removeEventListener("krondocs:notifications-unread", onUnread);
  }, []);

  function handleMobileNewChat() {
    window.dispatchEvent(new CustomEvent("krondocs:quick-new-chat"));
  }

  function handleMobileNotifications() {
    window.dispatchEvent(new CustomEvent("krondocs:toggle-notifications"));
  }

  const shellStyle =
    !mobile && sidebarOpen
      ? ({ "--sidebar-width": `${sidebarResize.width}px` } as CSSProperties)
      : undefined;

  return (
    <SidebarResizeContext.Provider value={sidebarResize}>
      <div
        className={`app-shell ${sidebarOpen ? "" : "sidebar-collapsed"} ${sidebarResize.isResizing ? "is-resizing" : ""}`.trim()}
        style={shellStyle}
      >
        <a className="skip-link" href="#main-content">
          Saltar al contenido
        </a>
        {mobile ? (
          <>
            <div
              className="mobile-topbar"
              role="region"
              aria-label="Barra superior móvil"
            >
              <IconButton
                className="workspace-menu"
                aria-label="Abrir navegación"
                aria-expanded={sidebarOpen}
                aria-controls={sidebarOpen ? "mobile-navigation" : undefined}
                onClick={() => onSidebarChange(true)}
              >
                <Menu size={20} />
              </IconButton>
              <span className="mobile-topbar-title">{pageTitle}</span>
              <div className="mobile-topbar-actions">
                <button
                  type="button"
                  className="mobile-notifications-btn"
                  aria-label={
                    showNotificationBadge && unreadCount > 0
                      ? `Notificaciones (${unreadCount} sin leer)`
                      : "Notificaciones"
                  }
                  title="Notificaciones"
                  onClick={handleMobileNotifications}
                >
                  <Bell size={18} aria-hidden="true" />
                  {showNotificationBadge && unreadCount > 0 && (
                    <span
                      className="notifications-bell-badge"
                      aria-hidden="true"
                    >
                      {unreadCount > 99 ? "99+" : unreadCount}
                    </span>
                  )}
                </button>
                {onNavigate && canUseChat ? (
                  <IconButton
                    className="mobile-new-chat-btn"
                    aria-label="Nuevo chat"
                    title="Nuevo chat"
                    onClick={handleMobileNewChat}
                  >
                    <Plus size={18} />
                  </IconButton>
                ) : null}
              </div>
            </div>
            {sidebarOpen && (
              <ModalDialog
                className="navigation-drawer"
                id="mobile-navigation"
                aria-label="Navegación principal"
                onClose={() => onSidebarChange(false)}
              >
                {sidebar}
              </ModalDialog>
            )}
          </>
        ) : (
          sidebar
        )}
        {children}
      </div>
    </SidebarResizeContext.Provider>
  );
}
