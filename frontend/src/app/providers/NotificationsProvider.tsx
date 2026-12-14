import { useAuthContext } from "@/app/providers/AuthProvider.tsx";
import {
  listNotifications,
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
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const requestSeqRef = useRef(0);

  const refresh = useCallback(async () => {
    if (!isAuthenticated || !documentAccessClient) {
      setItems([]);
      setError("");
      setLoading(false);
      return;
    }
    const seq = ++requestSeqRef.current;
    setLoading(true);
    try {
      const response = await listNotifications(documentAccessClient, 20);
      if (seq !== requestSeqRef.current) return;
      setItems(Array.isArray(response?.items) ? response.items : []);
      setError("");
    } catch (caught) {
      if (seq !== requestSeqRef.current) return;
      if (isIgnorableNotificationError(caught)) {
        setItems([]);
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
      setError("");
      setLoading(false);
      return;
    }
    void refresh();
  }, [isAuthenticated, storageScope, documentAccessClient, refresh]);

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
        setError("");
      } catch (caught) {
        if (!isIgnorableNotificationError(caught)) {
          setError(toError(caught).message);
        }
      }
    },
    [documentAccessClient, isAuthenticated],
  );

  const unreadCount = useMemo(
    () => items.filter((item) => item.status === "UNREAD").length,
    [items],
  );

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
    }),
    [items, unreadCount, loading, error, refresh, markAsRead],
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
