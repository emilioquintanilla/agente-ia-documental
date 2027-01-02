import { useNotificationsContext } from "@/app/providers/NotificationsProvider.tsx";
import { useUiPreferences } from "@/app/providers/UiPreferencesProvider.tsx";
import { appRoutes } from "@/app/router/routes.ts";
import { FloatingPortal } from "@/shared/components/FloatingPortal/FloatingPortal.tsx";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery.ts";
import { formatDate } from "@/shared/utils/format.ts";
import { Bell, Check, RefreshCw, X } from "@/shared/components/Icon";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export function NotificationsBell({
  onNavigate,
  onBeforeOpenMobile,
  variant = "sidebar",
  collapsed = false,
}: {
  onNavigate?: (route: string) => void;
  onBeforeOpenMobile?: () => void;
  variant?: "sidebar" | "mobile-host";
  collapsed?: boolean;
}) {
  const notifications = useNotificationsContext();
  const { preferences } = useUiPreferences();
  const isMobile = useMediaQuery("(max-width: 767px)");
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (variant !== "mobile-host") return;
    const onToggle = () => {
      setOpen((current) => {
        const next = !current;
        if (next) {
          void notifications?.refresh();
        }
        return next;
      });
    };
    window.addEventListener("krondocs:toggle-notifications", onToggle);
    return () =>
      window.removeEventListener("krondocs:toggle-notifications", onToggle);
  }, [notifications, variant]);

  useEffect(() => {
    if (variant !== "mobile-host" || !open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, variant]);

  if (!notifications) return null;

  const {
    items,
    unreadCount,
    loading,
    error,
    refresh,
    markAsRead,
    markAllAsRead,
  } = notifications;
  const showBadge = preferences.showNotificationBadge && unreadCount > 0;

  function handleOpenNotification(notification: (typeof items)[number]) {
    if (notification.status === "UNREAD") {
      void markAsRead(notification);
    }
    setOpen(false);
    if (!onNavigate) return;
    if (notification.assignmentId) {
      onNavigate(appRoutes.documentAssignments);
    } else if (notification.documentId) {
      onNavigate(appRoutes.documents);
    } else {
      onNavigate(appRoutes.documentNotifications);
    }
  }

  function togglePopover() {
    if (variant === "sidebar" && isMobile) {
      onBeforeOpenMobile?.();
      requestAnimationFrame(() => {
        window.dispatchEvent(new CustomEvent("krondocs:toggle-notifications"));
      });
      return;
    }
    setOpen((current) => {
      const next = !current;
      if (next) {
        void refresh();
      }
      return next;
    });
  }

  const popoverBody = (
    <>
      <div className="notifications-popover-header">
        <div>
          <strong>Notificaciones</strong>
          <span>
            {unreadCount > 0 ? `${unreadCount} sin leer` : "Todo al día"}
          </span>
        </div>
        <div className="notifications-popover-header-actions">
          {unreadCount > 0 && (
            <button
              type="button"
              className="notifications-mark-read-btn"
              onClick={() => void markAllAsRead()}
              disabled={loading}
              title="Marcar todas como leídas"
            >
              <Check size={13} aria-hidden="true" />
              <span>Marcar todas</span>
            </button>
          )}
          <button
            type="button"
            className="notifications-popover-refresh"
            onClick={() => void refresh()}
            disabled={loading}
            aria-label="Actualizar notificaciones"
            title="Actualizar notificaciones"
          >
            <RefreshCw
              size={14}
              className={loading ? "spin-icon" : ""}
              aria-hidden="true"
            />
          </button>
          {variant === "mobile-host" && (
            <button
              type="button"
              className="notifications-popover-refresh"
              onClick={() => setOpen(false)}
              aria-label="Cerrar notificaciones"
              title="Cerrar"
            >
              <X size={14} aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      <div className="notifications-popover-body">
        {error && (
          <p className="notifications-popover-error" role="alert">
            {error}
          </p>
        )}
        {items.length === 0 && !loading ? (
          <div className="notifications-popover-empty">
            <p>No tienes notificaciones pendientes.</p>
            {onNavigate && (
              <button
                type="button"
                className="notifications-popover-link"
                onClick={() => {
                  setOpen(false);
                  onNavigate(appRoutes.documentAssignments);
                }}
              >
                Ir a mis asignaciones
              </button>
            )}
          </div>
        ) : (
          <ul className="notifications-popover-list">
            {items.map((notification) => {
              const isUnread = notification.status === "UNREAD";
              return (
                <li
                  key={notification.notificationId}
                  className={`notifications-popover-item ${isUnread ? "is-unread" : ""}`.trim()}
                >
                  <button
                    type="button"
                    className="notifications-popover-item-copy"
                    style={{
                      background: "transparent",
                      border: 0,
                      padding: 0,
                      textAlign: "left",
                      cursor: "pointer",
                      color: "inherit",
                      flex: 1,
                    }}
                    onClick={() => handleOpenNotification(notification)}
                  >
                    <strong>{notification.title}</strong>
                    {notification.body && <p>{notification.body}</p>}
                    <small>{formatDate(notification.createdAt)}</small>
                  </button>
                  {isUnread && (
                    <button
                      type="button"
                      className="notifications-mark-read-btn"
                      onClick={() => void markAsRead(notification)}
                      aria-label={`Marcar como leída: ${notification.title}`}
                      title="Marcar como leída"
                    >
                      <Check size={13} aria-hidden="true" />
                      <span>Leída</span>
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {onNavigate && (
        <div className="notifications-popover-footer">
          <button
            type="button"
            className="notifications-popover-link"
            onClick={() => {
              setOpen(false);
              onNavigate(appRoutes.documentNotifications);
            }}
          >
            Ver historial completo
          </button>
        </div>
      )}
    </>
  );

  if (variant === "mobile-host") {
    if (!open || typeof document === "undefined") return null;
    return createPortal(
      <div
        className="notifications-mobile-backdrop"
        onMouseDown={(event) => {
          if (event.target === event.currentTarget) setOpen(false);
        }}
      >
        <div
          className="floating-portal-surface notifications-popover notifications-popover--mobile"
          role="dialog"
          aria-label="Centro de notificaciones"
        >
          {popoverBody}
        </div>
      </div>,
      document.body,
    );
  }

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        className={`sidebar-nav-item sidebar-notifications-item ${open ? "active" : ""}`.trim()}
        aria-label={
          unreadCount > 0
            ? `Notificaciones (${unreadCount} sin leer)`
            : "Notificaciones"
        }
        aria-expanded={open}
        aria-haspopup="dialog"
        title={
          unreadCount > 0
            ? `Notificaciones (${unreadCount} sin leer)`
            : "Notificaciones"
        }
        onClick={togglePopover}
      >
        <span className="sidebar-bell-icon-wrap">
          <Bell size={17} aria-hidden="true" />
          {collapsed && showBadge && (
            <span className="sidebar-bell-dot" aria-hidden="true" />
          )}
        </span>
        <span>Notificaciones</span>
        {!collapsed && showBadge && (
          <span className="sidebar-nav-badge" aria-hidden="true">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      <FloatingPortal
        open={open}
        anchorRef={triggerRef}
        onClose={() => setOpen(false)}
        placement="right-start"
        offset={10}
        role="dialog"
        ariaLabel="Centro de notificaciones"
        zIndexLayer="popover"
        className="notifications-popover"
      >
        {popoverBody}
      </FloatingPortal>
    </>
  );
}
