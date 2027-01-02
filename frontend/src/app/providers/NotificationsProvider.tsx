import { useAuthContext } from "@/app/providers/AuthProvider.tsx";
import {
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  type Notification,
} from "@/features/document-access/api/document-access.api.ts";
import { toError } from "@/shared/lib/errors.ts";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type PropsWithChildren,
} from "react";

export interface NotificationsContextValue {
  items: Notification[];
  unreadCount: number;
  loading: boolean;
  error: string;
  refresh: () => Promise<void>;
  markAsRead: (notification: Notification) => Promise<void>;
  markAllAsRead: () => Promise<void>;
}

const NotificationsContext = createContext<NotificationsContextValue | null>(
  null,
);

function isIgnorableNotificationError(caught: unknown): boolean {
  const status =
    typeof caught === "object" && caught !== null && "status" in caught
      ? Number((caught as { status?: unknown }).status)
      : 0;
  if (status === 403 || status === 404 || status === 401) return true;
  const message = caught instanceof Error ? caught.message.toLowerCase() : "";
  return message.includes("403") || message.includes("404");
}

export function NotificationsProvider({ children }: PropsWithChildren) {
  const { isAuthenticated, storageScope, documentAccessClient } =
    useAuthContext();
  const [items, setItems] = useState<Notification[]>([]);
  const [serverUnreadCount, setServerUnreadCount] = useState<number | null>(
    null,
  );
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const requestSeqRef = useRef(0);

  const refresh = useCallback(async () => {
    if (!isAuthenticated || !documentAccessClient) {
      setItems([]);
      setServerUnreadCount(null);
      setError("");
      setLoading(false);
      return;
    }
    const seq = ++requestSeqRef.current;
    setLoading(true);
    try {
      const response = await listNotifications(documentAccessClient, 0);
      if (seq !== requestSeqRef.current) return;
      const loaded = Array.isArray(response?.items) ? response.items : [];
      setItems(loaded);
      setServerUnreadCount(
        typeof response?.unreadCount === "number" ? response.unreadCount : null,
      );
      setError("");
    } catch (caught) {
      if (seq !== requestSeqRef.current) return;
      if (isIgnorableNotificationError(caught)) {
        setItems([]);
        setServerUnreadCount(0);
        setError("");
      } else {
        setError(toError(caught).message);
      }
    } finally {
      if (seq === requestSeqRef.current) {
        setLoading(false);
      }
    }
  }, [documentAccessClient, isAuthenticated]);

  useEffect(() => {
    requestSeqRef.current += 1;
    if (!isAuthenticated || !documentAccessClient) {
      setItems([]);
      setServerUnreadCount(null);
      setError("");
      setLoading(false);
      return;
    }
    void refresh();
  }, [isAuthenticated, storageScope, documentAccessClient, refresh]);

  useEffect(() => {
    if (
      !isAuthenticated ||
      !documentAccessClient ||
      typeof window === "undefined"
    )
      return;
    const onFocus = () => {
      if (document.visibilityState !== "hidden") {
        void refresh();
      }
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onFocus);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onFocus);
    };
  }, [isAuthenticated, documentAccessClient, refresh]);

  const markAsRead = useCallback(
    async (notification: Notification) => {
      if (!isAuthenticated || !documentAccessClient) return;
      try {
        await markNotificationRead(
          documentAccessClient,
          notification.notificationId,
        );
        setItems((current) =>
          current.map((item) =>
            item.notificationId === notification.notificationId
              ? { ...item, status: "READ" }
              : item,
          ),
        );
        setServerUnreadCount((prev) =>
          prev === null ? null : Math.max(0, prev - 1),
        );
        setError("");
      } catch (caught) {
        if (!isIgnorableNotificationError(caught)) {
          setError(toError(caught).message);
        }
      }
    },
    [documentAccessClient, isAuthenticated],
  );

  const markAllAsRead = useCallback(async () => {
    if (!isAuthenticated || !documentAccessClient) return;
    try {
      await markAllNotificationsRead(documentAccessClient);
      setItems((current) =>
        current.map((item) =>
          item.status === "UNREAD" ? { ...item, status: "READ" } : item,
        ),
      );
      setServerUnreadCount(0);
      setError("");
    } catch (caught) {
      if (!isIgnorableNotificationError(caught)) {
        setError(toError(caught).message);
      }
    }
  }, [documentAccessClient, isAuthenticated]);

  const unreadCount = useMemo(() => {
    if (typeof serverUnreadCount === "number") return serverUnreadCount;
    return items.filter((item) => item.status === "UNREAD").length;
  }, [items, serverUnreadCount]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    window.dispatchEvent(
      new CustomEvent("krondocs:notifications-unread", {
        detail: { count: unreadCount },
      }),
    );
  }, [unreadCount]);

  const value = useMemo<NotificationsContextValue>(
    () => ({
      items,
      unreadCount,
      loading,
      error,
      refresh,
      markAsRead,
      markAllAsRead,
    }),
    [items, unreadCount, loading, error, refresh, markAsRead, markAllAsRead],
  );

  return (
    <NotificationsContext.Provider value={value}>
      {children}
    </NotificationsContext.Provider>
  );
}

export function useNotificationsContext(): NotificationsContextValue | null {
  return useContext(NotificationsContext);
}
