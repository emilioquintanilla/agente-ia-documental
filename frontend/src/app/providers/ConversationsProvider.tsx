import { useAuthContext } from "@/app/providers/AuthProvider.tsx";
import { useConversations } from "@/features/conversations/hooks/useConversations.ts";
import { createContext, useContext, type PropsWithChildren } from "react";

export type ConversationsContextValue = ReturnType<typeof useConversations>;

const ConversationsContext = createContext<ConversationsContextValue | null>(
  null,
);

export function ConversationsProvider({ children }: PropsWithChildren) {
  const {
    isAuthenticated,
    storageScope,
    conversationClient,
    documentSearchClient,
  } = useAuthContext();

  const value = useConversations(
    isAuthenticated ? storageScope : "",
    isAuthenticated ? conversationClient : null,
    isAuthenticated ? documentSearchClient : null,
    isAuthenticated,
  );

  return (
    <ConversationsContext.Provider value={value}>
      {children}
    </ConversationsContext.Provider>
  );
}

export function useConversationsContext(): ConversationsContextValue | null {
  return useContext(ConversationsContext);
}
