import type {
  Conversation,
  Message,
} from "@/entities/conversation/model/types.ts";
import type { DocumentItem } from "@/entities/document/model/types.ts";
import type { MaybeClient } from "@/shared/api/types.ts";
import { toError } from "@/shared/lib/errors.ts";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  createDraftConversation,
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
  enabled = true,
) {
  const [conversations, setConversations] = useState<Conversation[]>(() =>
    enabled && scope ? loadConversations(scope) : [],
  );
  const [draftConversation, setDraftConversation] = useState<Conversation>(() =>
    createDraftConversation(),
  );
  const [activeId, setActiveId] = useState<string | null>(null);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState("");
  const [historyRequest, setHistoryRequest] = useState<{
    id: string;
    pending: boolean;
    error?: string;
  } | null>(null);

  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;
  const draftRef = useRef(draftConversation);
  draftRef.current = draftConversation;
  const activeIdRef = useRef(activeId);
  activeIdRef.current = activeId;
  const pendingMaterializeRef = useRef<Promise<Conversation> | null>(null);

  const activeConversation = useMemo(() => {
    if (activeId) {
      const found = conversations.find((item) => item.id === activeId);
      if (found) return found;
    }
    return draftConversation;
  }, [activeId, conversations, draftConversation]);

  const activeConversationRef = useRef(activeConversation);
  activeConversationRef.current = activeConversation;

  // Reset cleanly on logout, user switch, or tenant switch (always start on a fresh draft chat)
  useEffect(() => {
    pendingMaterializeRef.current = null;
    setSyncError("");
    setHistoryRequest(null);
    const freshDraft = createDraftConversation();
    setDraftConversation(freshDraft);

    if (!enabled || !scope) {
      setConversations([]);
      setActiveId(null);
      return;
    }

    const nextConversations = loadConversations(scope);
    setConversations(nextConversations);
    setActiveId(null);
  }, [enabled, scope]);

  useEffect(() => {
    if (enabled && scope) {
      saveConversations(conversations, scope);
    }
  }, [conversations, enabled, scope]);

  useEffect(() => {
    if (!enabled || !conversationClient || !scope) return;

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
        const currentActiveId = activeIdRef.current;
        const activeInFlight =
          currentActiveId &&
          currentActiveId !== draftRef.current.id &&
          !remoteConversations.some((item) => item.id === currentActiveId)
            ? conversationsRef.current.find(
                (item) => item.id === currentActiveId,
              ) || null
            : null;
        const mergedConversations = activeInFlight
          ? [activeInFlight, ...remoteConversations]
          : remoteConversations;
        setConversations(mergedConversations);
        setActiveId((current) => {
          if (!current || current === draftRef.current.id) return null;
          if (mergedConversations.some((item) => item.id === current)) {
            return current;
          }
          return null;
        });
        saveConversations(mergedConversations, scope);
      } catch (caughtError) {
        const requestError = toError(caughtError);
        if (isMounted) setSyncError(requestError.message);
      } finally {
        if (isMounted) setIsSyncing(false);
      }
    }

    void loadRemoteConversations();

    return () => {
      isMounted = false;
    };
  }, [conversationClient, documentSearchClient, enabled, scope]);

  const updatePersistedConversation = useCallback(
    (id: string, updater: (conversation: Conversation) => Conversation) => {
      setConversations((current) => {
        const next = current.map((conversation) => {
          if (conversation.id !== id) return conversation;
          const updated = updater(conversation);
          return { ...updated, updatedAt: Date.now() };
        });
        if (enabled && scope) saveConversations(next, scope);
        return next;
      });
    },
    [enabled, scope],
  );

  const ensurePersistedConversation = useCallback(
    async (seedTitle?: string): Promise<Conversation> => {
      const current = activeConversationRef.current;
      if (current && !current.isDraft) {
        return current;
      }
      if (pendingMaterializeRef.current) {
        return pendingMaterializeRef.current;
      }

      const work = (async () => {
        const draft = draftRef.current;
        const resolvedTitle = seedTitle
          ? buildConversationTitle(seedTitle, DEFAULT_CONVERSATION_TITLE)
          : draft.title || DEFAULT_CONVERSATION_TITLE;
        let persisted: Conversation = {
          ...draft,
          id: `local-${crypto.randomUUID ? crypto.randomUUID() : Date.now()}`,
          title: resolvedTitle,
          updatedAt: Date.now(),
          isDraft: false,
        };

        if (enabled && conversationClient) {
          try {
            const remote = await createRemoteConversation(
              conversationClient,
              resolvedTitle,
            );
            persisted = {
              id: remote.conversation_id,
              title: remote.title || resolvedTitle,
              updatedAt: remote.updated_at
                ? new Date(remote.updated_at).getTime()
                : Date.now(),
              selectedDocuments: draft.selectedDocuments || [],
              messages: draft.messages || [],
              isDraft: false,
            };

            if (persisted.selectedDocuments.length > 0) {
              await Promise.allSettled(
                persisted.selectedDocuments.map((doc) =>
                  addRemoteConversationDocument(
                    conversationClient,
                    persisted.id,
                    doc.documentId,
                  ),
                ),
              );
            }
          } catch (caughtError) {
            setSyncError(toError(caughtError).message);
          }
        }

        setConversations((prev) => {
          const next = [
            persisted,
            ...prev.filter((c) => c.id !== persisted.id),
          ];
          if (enabled && scope) saveConversations(next, scope);
          return next;
        });
        setActiveId(persisted.id);
        activeIdRef.current = persisted.id;
        activeConversationRef.current = persisted;
        setDraftConversation(createDraftConversation());
        return persisted;
      })();

      pendingMaterializeRef.current = work;
      try {
        return await work;
      } finally {
        pendingMaterializeRef.current = null;
      }
    },
    [conversationClient, enabled, scope],
  );

  const addMessage = useCallback(
    (message: Message, explicitConversationId?: string) => {
      const target =
        (explicitConversationId
          ? conversationsRef.current.find(
              (c) => c.id === explicitConversationId,
            )
          : null) || activeConversationRef.current;

      const optimisticMessage: Message = message.id
        ? message
        : {
            ...message,
            id: `local-${crypto.randomUUID ? crypto.randomUUID() : Date.now()}`,
          };

      // If still on a local draft, materialize first then persist the message
      if (!target || target.isDraft) {
        const seedTitle =
          optimisticMessage.role === "user"
            ? optimisticMessage.content
            : undefined;
        setDraftConversation((prev) => ({
          ...prev,
          title: seedTitle
            ? buildConversationTitle(seedTitle, DEFAULT_CONVERSATION_TITLE)
            : prev.title,
          messages: [...prev.messages, optimisticMessage],
          updatedAt: Date.now(),
        }));
        void ensurePersistedConversation(seedTitle).then((persisted) => {
          updatePersistedConversation(persisted.id, (conversation) => {
            const exists = conversation.messages.some(
              (item) => item.id === optimisticMessage.id,
            );
            return exists
              ? conversation
              : {
                  ...conversation,
                  messages: [...conversation.messages, optimisticMessage],
                };
          });
          if (enabled && conversationClient) {
            addRemoteMessage(
              conversationClient,
              persisted.id,
              optimisticMessage,
            )
              .then((remoteMessage) => {
                updatePersistedConversation(persisted.id, (conversation) => ({
                  ...conversation,
                  messages: conversation.messages.map((item) =>
                    item.id === optimisticMessage.id
                      ? { ...optimisticMessage, ...remoteMessage }
                      : item,
                  ),
                }));
              })
              .catch((requestError) => {
                setSyncError(toError(requestError).message);
              });
          }
        });
        return;
      }

      const conversationId = target.id;
      const nextTitle =
        target.title === DEFAULT_CONVERSATION_TITLE &&
        optimisticMessage.role === "user"
          ? buildConversationTitle(
              optimisticMessage.content,
              DEFAULT_CONVERSATION_TITLE,
            )
          : target.title;

      updatePersistedConversation(conversationId, (conversation) => ({
        ...conversation,
        title: nextTitle,
        messages: [...conversation.messages, optimisticMessage],
      }));

      if (enabled && conversationClient) {
        addRemoteMessage(conversationClient, conversationId, optimisticMessage)
          .then((remoteMessage) => {
            updatePersistedConversation(conversationId, (conversation) => ({
              ...conversation,
              messages: conversation.messages.map((item) =>
                item.id === optimisticMessage.id
                  ? { ...optimisticMessage, ...remoteMessage }
                  : item,
              ),
            }));
          })
          .catch((requestError) => {
            setSyncError(toError(requestError).message);
          });

        if (nextTitle !== target.title) {
          updateRemoteConversation(conversationClient, conversationId, {
            title: nextTitle,
          }).catch((requestError) => {
            setSyncError(toError(requestError).message);
          });
        }
      }
    },
    [
      conversationClient,
      enabled,
      ensurePersistedConversation,
      updatePersistedConversation,
    ],
  );

  const loadOlderMessages = useCallback(async () => {
    const current = activeConversationRef.current;
    const { id, historyBefore, isDraft } = current || {};
    if (
      !enabled ||
      !conversationClient ||
      !historyBefore ||
      isDraft ||
      historyRequest?.pending
    )
      return;

    setHistoryRequest({ id, pending: true });
    try {
      const page = await listMessagePage(conversationClient, id, historyBefore);
      setConversations((items) =>
        items.map((conversation) => {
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
  }, [conversationClient, enabled, historyRequest?.pending]);

  // Starts a clean local draft WITHOUT persisting an empty "Nuevo chat" record to backend/Recientes
  const createNewConversation = useCallback(async () => {
    const freshDraft = createDraftConversation();
    setDraftConversation(freshDraft);
    draftRef.current = freshDraft;
    setActiveId(null);
    activeIdRef.current = null;
    activeConversationRef.current = freshDraft;
  }, []);

  const setSelectedDocuments = useCallback(
    async (documents: DocumentItem[]) => {
      const normalizedDocuments = uniqueDocuments(documents);
      const current = activeConversationRef.current;

      if (!current || current.isDraft) {
        setDraftConversation((prev) => ({
          ...prev,
          selectedDocuments: normalizedDocuments,
          updatedAt: Date.now(),
        }));
        return;
      }

      const previousDocumentIds = new Set(
        (current.selectedDocuments || []).map(
          (document) => document.documentId,
        ),
      );
      const nextDocumentIds = new Set(
        normalizedDocuments.map((document) => document.documentId),
      );

      updatePersistedConversation(current.id, (conversation) => ({
        ...conversation,
        selectedDocuments: normalizedDocuments,
      }));

      if (enabled && conversationClient) {
        const operations: Promise<unknown>[] = [
          ...normalizedDocuments
            .filter((document) => !previousDocumentIds.has(document.documentId))
            .map((document) =>
              addRemoteConversationDocument(
                conversationClient,
                current.id,
                document.documentId,
              ),
            ),
          ...[...previousDocumentIds]
            .filter((documentId) => !nextDocumentIds.has(documentId))
            .map((documentId) =>
              removeRemoteConversationDocument(
                conversationClient,
                current.id,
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
    },
    [conversationClient, enabled, updatePersistedConversation],
  );

  // Deleting the active conversation returns cleanly to a fresh local draft without creating an empty remote row
  const deleteConversation = useCallback(
    (id: string) => {
      const deletingActive = activeIdRef.current === id;
      setConversations((current) => {
        const next = current.filter((conversation) => conversation.id !== id);
        if (enabled && scope) saveConversations(next, scope);
        return next;
      });

      if (deletingActive) {
        const freshDraft = createDraftConversation();
        setDraftConversation(freshDraft);
        draftRef.current = freshDraft;
        setActiveId(null);
        activeIdRef.current = null;
        activeConversationRef.current = freshDraft;
      }

      if (enabled && conversationClient && !id.startsWith("draft-")) {
        deleteRemoteConversation(conversationClient, id).catch(
          (requestError) => {
            setSyncError(toError(requestError).message);
          },
        );
      }
    },
    [conversationClient, enabled, scope],
  );

  const selectConversation = useCallback((id: string | null) => {
    setActiveId(id);
  }, []);

  const syncDocumentFilename = useCallback(
    (documentId: string, filename: string) => {
      if (!documentId || !filename) return;
      setDraftConversation((current) => {
        if (
          !(current.selectedDocuments || []).some(
            (doc) => doc.documentId === documentId,
          )
        ) {
          return current;
        }
        const updated = {
          ...current,
          selectedDocuments: (current.selectedDocuments || []).map((doc) =>
            doc.documentId === documentId ? { ...doc, filename } : doc,
          ),
        };
        draftRef.current = updated;
        return updated;
      });
      setConversations((current) => {
        let changed = false;
        const next = current.map((conversation) => {
          const docs = conversation.selectedDocuments || [];
          if (!docs.some((doc) => doc.documentId === documentId)) {
            return conversation;
          }
          changed = true;
          return {
            ...conversation,
            selectedDocuments: docs.map((doc) =>
              doc.documentId === documentId ? { ...doc, filename } : doc,
            ),
          };
        });
        if (changed && enabled && scope) {
          saveConversations(next, scope);
        }
        return changed ? next : current;
      });
    },
    [enabled, scope],
  );

  useEffect(() => {
    if (!enabled || typeof window === "undefined") return;
    const onDocumentRenamed = (event: Event) => {
      const detail = (
        event as CustomEvent<{ documentId?: string; filename?: string }>
      ).detail;
      if (detail?.documentId && detail?.filename) {
        syncDocumentFilename(detail.documentId, detail.filename);
      }
    };
    window.addEventListener("krondocs:document-renamed", onDocumentRenamed);
    return () =>
      window.removeEventListener(
        "krondocs:document-renamed",
        onDocumentRenamed,
      );
  }, [enabled, syncDocumentFilename]);

  const renameConversation = useCallback(
    async (id: string, nextTitle: string) => {
      const cleanTitle = nextTitle.trim().slice(0, 120);
      if (!id || !cleanTitle) return;
      setConversations((current) => {
        const next = current.map((conversation) =>
          conversation.id === id
            ? { ...conversation, title: cleanTitle, updatedAt: Date.now() }
            : conversation,
        );
        if (enabled && scope) {
          saveConversations(next, scope);
        }
        return next;
      });
      if (conversationClient) {
        try {
          await updateRemoteConversation(conversationClient, id, {
            title: cleanTitle,
          });
        } catch (caughtError) {
          setSyncError(toError(caughtError).message);
        }
      }
    },
    [conversationClient, enabled, scope],
  );

  return {
    conversations,
    activeConversation,
    activeId: activeConversation.id,
    isSyncing,
    syncError,
    historyLoading: Boolean(historyRequest?.pending),
    historyError:
      historyRequest?.id === activeConversation?.id
        ? historyRequest?.error
        : "",
    loadOlderMessages,
    setActiveId: selectConversation,
    ensurePersistedConversation,
    addMessage,
    setSelectedDocuments,
    syncDocumentFilename,
    createNewConversation,
    renameConversation,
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
