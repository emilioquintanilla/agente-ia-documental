import type {
  Conversation,
  Message,
} from "@/entities/conversation/model/types.ts";
import type { DocumentItem } from "@/entities/document/model/types.ts";
import type { MaybeClient } from "@/shared/api/types.ts";
import { toError } from "@/shared/lib/errors.ts";
import { useEffect, useMemo, useState } from "react";

import {
  createConversation,
  DEFAULT_CONVERSATION_TITLE,
} from "@/entities/conversation/model/conversation.factory";
import {
  loadConversations,
  saveConversations,
} from "@/entities/conversation/model/conversation.storage";
import {
  PLACEHOLDER_DOCUMENT_FILENAME,
  addRemoteConversationDocument,
  addRemoteMessage,
  createRemoteConversation,
  deleteRemoteConversation,
  listHydratedConversations,
  listMessagePage,
  removeRemoteConversationDocument,
  updateRemoteConversation,
} from "@/features/conversations/api/conversations.api";
import { buildChatSelection } from "@/features/document-search/api/document-search.api";
import { buildConversationTitle } from "@/shared/utils/text.ts";

export const MAX_CHAT_SELECTED_DOCUMENTS = 12;

export function hasRealDocumentFilename(filename?: string | null): boolean {
  const clean = (filename || "").trim();
  return Boolean(clean && clean !== PLACEHOLDER_DOCUMENT_FILENAME);
}

export function mergeSelectedDocuments(
  existing: DocumentItem[] = [],
  incoming: DocumentItem[] = [],
  maxLimit = MAX_CHAT_SELECTED_DOCUMENTS,
): { documents: DocumentItem[]; limitExceeded: boolean } {
  const byId = new Map<string, DocumentItem>();
  for (const doc of existing) {
    if (doc?.documentId) byId.set(doc.documentId, doc);
  }
  let limitExceeded = false;
  for (const doc of incoming) {
    if (!doc?.documentId) continue;
    const prev = byId.get(doc.documentId);
    if (prev) {
      byId.set(doc.documentId, {
        ...prev,
        ...doc,
        filename: hasRealDocumentFilename(doc.filename)
          ? doc.filename
          : prev.filename,
      });
      continue;
    }
    if (byId.size >= maxLimit) {
      limitExceeded = true;
      continue;
    }
    byId.set(doc.documentId, doc);
  }
  return { documents: [...byId.values()], limitExceeded };
}

export function applyResolvedDocumentMetadata(
  conversations: Conversation[],
  metadataById: Map<string, DocumentItem>,
): Conversation[] {
  if (!metadataById.size) return conversations;
  return conversations.map((conversation) => ({
    ...conversation,
    selectedDocuments: (conversation.selectedDocuments || []).map((doc) => {
      const resolved = metadataById.get(doc.documentId);
      if (!resolved) return doc;
      return {
        ...doc,
        ...resolved,
        filename: hasRealDocumentFilename(resolved.filename)
          ? resolved.filename
          : doc.filename,
      };
    }),
  }));
}

export function useConversations(
  scope: string,
  conversationClient: MaybeClient = null,
  documentSearchClient: MaybeClient = null,
) {
  const [conversations, setConversations] = useState(() =>
    loadConversations(scope),
  );
  const [activeId, setActiveId] = useState(() => conversations[0]?.id);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState("");
  const [historyRequest, setHistoryRequest] = useState<{
    id: string;
    pending: boolean;
    error?: string;
  } | null>(null);

  const activeConversation = useMemo(
    () =>
      conversations.find((item) => item.id === activeId) || conversations[0],
    [activeId, conversations],
  );

  useEffect(() => {
    saveConversations(conversations, scope);
  }, [conversations, scope]);

  useEffect(() => {
    const nextConversations = loadConversations(scope);
    setConversations(nextConversations);
    setActiveId(nextConversations[0]?.id);
  }, [scope]);

  useEffect(() => {
    if (!conversationClient) return;

    let isMounted = true;

    async function loadRemoteConversations() {
      setIsSyncing(true);
      setSyncError("");

      try {
        const cachedMetadata = new Map<string, DocumentItem>();
        for (const cached of loadConversations(scope)) {
          for (const doc of cached.selectedDocuments || []) {
            if (doc?.documentId && hasRealDocumentFilename(doc.filename)) {
              cachedMetadata.set(doc.documentId, doc);
            }
          }
        }

        let remoteConversations =
          await listHydratedConversations(conversationClient);

        if (!remoteConversations.length) {
          const remote = await createRemoteConversation(conversationClient);
          remoteConversations = [
            {
              id: remote.conversation_id,
              title: remote.title || DEFAULT_CONVERSATION_TITLE,
              updatedAt: remote.updated_at
                ? new Date(remote.updated_at).getTime()
                : Date.now(),
              selectedDocuments: [],
              messages: [],
            },
          ];
        }

        remoteConversations = applyResolvedDocumentMetadata(
          remoteConversations,
          cachedMetadata,
        );

        const unresolvedIds = [
          ...new Set(
            remoteConversations.flatMap((conversation) =>
              (conversation.selectedDocuments || [])
                .filter((doc) => !hasRealDocumentFilename(doc.filename))
                .map((doc) => doc.documentId)
                .filter(Boolean),
            ),
          ),
        ];

        if (unresolvedIds.length > 0 && documentSearchClient) {
          const resolvedMetadata = new Map<string, DocumentItem>();
          for (
            let i = 0;
            i < unresolvedIds.length;
            i += MAX_CHAT_SELECTED_DOCUMENTS
          ) {
            const batch = unresolvedIds.slice(
              i,
              i + MAX_CHAT_SELECTED_DOCUMENTS,
            );
            try {
              const selection = await buildChatSelection(documentSearchClient, {
                documentIds: batch,
              });
              for (const doc of selection.documents || []) {
                if (doc?.documentId && hasRealDocumentFilename(doc.filename)) {
                  resolvedMetadata.set(doc.documentId, doc);
                }
              }
            } catch {
              // Keep graceful fallback if a selected document is no longer available.
            }
          }
          remoteConversations = applyResolvedDocumentMetadata(
            remoteConversations,
            resolvedMetadata,
          );
        }

        if (!isMounted) return;
        setConversations(remoteConversations);
        setActiveId(
          (current) =>
            remoteConversations.find(
              (conversation) => conversation.id === current,
            )?.id || remoteConversations[0]?.id,
        );
        saveConversations(remoteConversations, scope);
      } catch (caughtError) {
        const requestError = toError(caughtError);
        if (isMounted) setSyncError(requestError.message);
      } finally {
        if (isMounted) setIsSyncing(false);
      }
    }

    loadRemoteConversations();

    return () => {
      isMounted = false;
    };
  }, [conversationClient, documentSearchClient, scope]);

  function updateConversation(
    id: string,
    updater: (conversation: Conversation) => Conversation,
  ) {
    setConversations((current) => {
      const next = current.map((conversation) => {
        if (conversation.id !== id) return conversation;
        const updated = updater(conversation);
        return { ...updated, updatedAt: Date.now() };
      });
      saveConversations(next, scope);
      return next;
    });
  }

  function addMessage(message: Message) {
    const conversationId = activeConversation.id;
    const optimisticMessage = message.id
      ? message
      : {
          ...message,
          id: `local-${crypto.randomUUID ? crypto.randomUUID() : Date.now()}`,
        };
    const nextTitle =
      activeConversation.title === DEFAULT_CONVERSATION_TITLE &&
      optimisticMessage.role === "user"
        ? buildConversationTitle(
            optimisticMessage.content,
            DEFAULT_CONVERSATION_TITLE,
          )
        : activeConversation.title;

    updateConversation(activeConversation.id, (conversation) => ({
      ...conversation,
      title: nextTitle,
      messages: [...conversation.messages, optimisticMessage],
    }));

    if (conversationClient) {
      addRemoteMessage(conversationClient, conversationId, optimisticMessage)
        .then((remoteMessage) => {
          updateConversation(conversationId, (conversation) => ({
            ...conversation,
            messages: conversation.messages.map((item) =>
              item.id === optimisticMessage.id
                ? { ...optimisticMessage, ...remoteMessage }
                : item,
            ),
          }));
        })
        .catch((requestError) => {
          setSyncError(requestError.message);
        });

      if (nextTitle !== activeConversation.title) {
        updateRemoteConversation(conversationClient, conversationId, {
          title: nextTitle,
        }).catch((requestError) => {
          setSyncError(requestError.message);
        });
      }
    }
  }

  async function loadOlderMessages() {
    const { id, historyBefore } = activeConversation || {};
    if (!conversationClient || !historyBefore || historyRequest?.pending)
      return;

    setHistoryRequest({ id, pending: true });
    try {
      const page = await listMessagePage(conversationClient, id, historyBefore);
      setConversations((current) =>
        current.map((conversation) => {
          if (
            conversation.id !== id ||
            conversation.historyBefore !== historyBefore
          )
            return conversation;
          const loadedIds = new Set(
            conversation.messages.map((message) => message.id),
          );
          return {
            ...conversation,
            historyBefore: page.historyBefore,
            messages: [
              ...page.messages.filter((message) => !loadedIds.has(message.id)),
              ...conversation.messages,
            ],
          };
        }),
      );
      setHistoryRequest(null);
    } catch (caughtError) {
      const requestError = toError(caughtError);
      setHistoryRequest({ id, pending: false, error: requestError.message });
    }
  }

  async function createNewConversation() {
    let conversation = createConversation();

    if (conversationClient) {
      try {
        const remote = await createRemoteConversation(conversationClient);
        conversation = {
          id: remote.conversation_id,
          title: remote.title || DEFAULT_CONVERSATION_TITLE,
          updatedAt: remote.updated_at
            ? new Date(remote.updated_at).getTime()
            : Date.now(),
          selectedDocuments: [],
          messages: [],
        };
      } catch (caughtError) {
        const requestError = toError(caughtError);
        setSyncError(requestError.message);
      }
    }

    setConversations((current) => [conversation, ...current]);
    setActiveId(conversation.id);
  }

  async function setSelectedDocuments(documents: DocumentItem[]) {
    const normalizedDocuments = uniqueDocuments(documents);
    const previousDocumentIds = new Set(
      (activeConversation.selectedDocuments || []).map(
        (document) => document.documentId,
      ),
    );
    const nextDocumentIds = new Set(
      normalizedDocuments.map((document) => document.documentId),
    );

    updateConversation(activeConversation.id, (conversation) => ({
      ...conversation,
      selectedDocuments: normalizedDocuments,
    }));

    if (conversationClient) {
      const operations: Promise<unknown>[] = [
        ...normalizedDocuments
          .filter((document) => !previousDocumentIds.has(document.documentId))
          .map((document) =>
            addRemoteConversationDocument(
              conversationClient,
              activeConversation.id,
              document.documentId,
            ),
          ),
        ...[...previousDocumentIds]
          .filter((documentId) => !nextDocumentIds.has(documentId))
          .map((documentId) =>
            removeRemoteConversationDocument(
              conversationClient,
              activeConversation.id,
              documentId,
            ),
          ),
      ];
      if (operations.length > 0) {
        const settled = await Promise.allSettled(operations);
        const firstRejected = settled.find(
          (result): result is PromiseRejectedResult =>
            result.status === "rejected",
        );
        if (firstRejected) {
          setSyncError(toError(firstRejected.reason).message);
        }
      }
    }
  }

  function deleteConversation(id: string) {
    setConversations((current) => {
      const next = current.filter((conversation) => conversation.id !== id);

      if (!next.length) {
        const fresh = createConversation();
        setActiveId(fresh.id);
        return [fresh];
      }

      if (id === activeId) {
        setActiveId(next[0].id);
      }

      return next;
    });

    if (conversationClient) {
      deleteRemoteConversation(conversationClient, id).catch((requestError) => {
        setSyncError(requestError.message);
      });
    }
  }

  return {
    conversations,
    activeConversation,
    activeId,
    isSyncing,
    syncError,
    historyLoading: Boolean(historyRequest?.pending),
    historyError:
      historyRequest?.id === activeConversation?.id
        ? historyRequest?.error
        : "",
    loadOlderMessages,
    setActiveId,
    addMessage,
    setSelectedDocuments,
    createNewConversation,
    deleteConversation,
  };
}

function uniqueDocuments(documents: DocumentItem[] = []) {
  const seen = new Set();
  return documents.filter((document) => {
    if (!document?.documentId || seen.has(document.documentId)) return false;
    seen.add(document.documentId);
    return true;
  });
}
