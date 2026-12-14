import type { Conversation, Message } from "./types.ts";
export const DEFAULT_CONVERSATION_TITLE = "Nuevo chat";
export const DRAFT_CONVERSATION_PREFIX = "draft-";

export function createSessionId() {
  return `blandskron-${crypto.randomUUID ? crypto.randomUUID() : Date.now()}`;
}

export function isStarterGreetingMessage(message?: Message | null): boolean {
  if (!message || message.role !== "assistant") return false;
  const text = (message.content || "").trim();
  return (
    text.startsWith("Soy KronDocs.") ||
    text.startsWith("Soy Blandskron Documental.")
  );
}

export function hasRealConversationMessages(
  conversation?: Conversation | null,
): boolean {
  if (!conversation) return false;
  if (conversation.historyBefore) return true;
  const messages = conversation.messages || [];
  if (messages.length === 0) return false;
  if (messages.length === 1 && isStarterGreetingMessage(messages[0])) {
    return false;
  }
  return true;
}

export function createDraftConversation(): Conversation {
  return {
    id: `${DRAFT_CONVERSATION_PREFIX}${crypto.randomUUID ? crypto.randomUUID() : Date.now()}`,
    title: DEFAULT_CONVERSATION_TITLE,
    updatedAt: Date.now(),
    selectedDocuments: [],
    messages: [],
    isDraft: true,
  };
}

export function createConversation(
  title = DEFAULT_CONVERSATION_TITLE,
): Conversation {
  return {
    id: createSessionId(),
    title,
    updatedAt: Date.now(),
    selectedDocuments: [],
    messages: [],
    isDraft: true,
  };
}
