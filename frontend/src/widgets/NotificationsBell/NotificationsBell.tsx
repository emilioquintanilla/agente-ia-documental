import { useNotificationsContext } from "@/app/providers/NotificationsProvider.tsx";
import { appRoutes } from "@/app/router/routes.ts";
import { formatDate } from "@/shared/utils/format.ts";
import { Bell, Check, RefreshCw } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export function NotificationsBell({
  onNavigate,
  variant = "desktop",
}: {
  onNavigate?: (route: string) => void;
  variant?: "desktop" | "mobile";
}) {
  const notifications = useNotificationsContext();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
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
  }, [notifications]);

  useEffect(() => {
    if (!open) return;
    function onOutsideClick(event: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) {
        const target = event.target as HTMLElement | null;
        if (target?.closest?.(".mobile-notifications-btn")) return;
        setOpen(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    }
    window.addEventListener("mousedown", onOutsideClick);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("mousedown", onOutsideClick);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  if (!notifications) return null;

  const { items, unreadCount, loading, error, refresh, markAsRead } =
    notifications;

  function togglePopover() {
    setOpen((current) => {
      const next = !current;
      if (next) {
        void refresh();
      }
      return next;
    });
  }

  return (
    <div
      className={`notifications-bell-wrap notifications-bell-wrap--${variant}`}
      ref={wrapRef}
    >
      <button
        ref={triggerRef}
        type="button"
        className={`notifications-bell-btn ${open ? "active" : ""}`.trim()}
        aria-label={
          unreadCount > 0
            ? `Notificaciones (${unreadCount} sin leer)`
            : "Notificaciones"
        }
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Notificaciones"
        onClick={togglePopover}
      >
        <Bell size={variant === "mobile" ? 18 : 17} aria-hidden="true" />
        {unreadCount > 0 && (
          <span className="notifications-bell-badge" aria-hidden="true">
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          className="notifications-popover"
          role="dialog"
          aria-label="Centro de notificaciones"
        >
          <div className="notifications-popover-header">
            <div>
              <strong>Notificaciones</strong>
              <span>
                {unreadCount > 0 ? `${unreadCount} sin leer` : "Todo al día"}
              </span>
            </div>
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
          </div>

          <div className="notifications-popover-body">
            {error && (
              <p className="notifications-popover-error" role="alert">
                {error}
              </p>
            )}
            {items.length === 0 && !loading ? (
              <p className="notifications-popover-empty">
                No tienes notificaciones pendientes.
              </p>
            ) : (
              <ul className="notifications-popover-list">
                {items.map((notification) => {
                  const isUnread = notification.status === "UNREAD";
                  return (
                    <li
                      key={notification.notificationId}
                      className={`notifications-popover-item ${isUnread ? "is-unread" : ""}`.trim()}
                    >
                      <div className="notifications-popover-item-copy">
                        <strong>{notification.title}</strong>
                        {notification.body && <p>{notification.body}</p>}
                        <small>{formatDate(notification.createdAt)}</small>
                      </div>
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
        </div>
      )}
    </div>
  );
}
