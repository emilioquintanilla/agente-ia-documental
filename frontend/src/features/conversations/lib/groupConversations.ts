import {
  DEFAULT_CONVERSATION_TITLE,
  hasRealConversationMessages,
} from "@/entities/conversation/model/conversation.factory.ts";
import type { Conversation } from "@/entities/conversation/model/types.ts";

export interface ConversationDateGroup {
  key: "today" | "week" | "older";
  label: string;
  items: Conversation[];
}

export function isVisibleRecentConversation(
  conversation?: Conversation | null,
): boolean {
  if (!conversation || conversation.isDraft) return false;
  if (hasRealConversationMessages(conversation)) return true;
  if ((conversation.selectedDocuments || []).length > 0) return true;
  const cleanTitle = (conversation.title || "").trim();
  return Boolean(cleanTitle && cleanTitle !== DEFAULT_CONVERSATION_TITLE);
}

export function groupConversationsByDate(
  conversations: Conversation[],
  now: Date = new Date(),
): ConversationDateGroup[] {
  const visible = conversations
    .filter(isVisibleRecentConversation)
    .sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));

  const startOfToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const sevenDaysAgo = startOfToday - 7 * 24 * 60 * 60 * 1000;

  const today: Conversation[] = [];
  const week: Conversation[] = [];
  const older: Conversation[] = [];

  for (const item of visible) {
    const ts = Number(item.updatedAt || 0);
    if (ts >= startOfToday) {
      today.push(item);
    } else if (ts >= sevenDaysAgo) {
      week.push(item);
    } else {
      older.push(item);
    }
  }

  const groups: ConversationDateGroup[] = [];
  if (today.length) groups.push({ key: "today", label: "Hoy", items: today });
  if (week.length)
    groups.push({ key: "week", label: "Últimos 7 días", items: week });
  if (older.length)
    groups.push({ key: "older", label: "Anteriores", items: older });
  return groups;
}
