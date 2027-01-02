import type {
  Conversation,
  Message,
} from "@/entities/conversation/model/types.ts";
import type { DocumentItem } from "@/entities/document/model/types.ts";
import type { TransferJournal } from "@/features/transfers/tracked-transfer.ts";
import type { MaybeClient } from "@/shared/api/types.ts";
import { toError } from "@/shared/lib/errors.ts";
import { useRef, useState } from "react";
import {
  createAssistantMessage,
  createUserMessage,
} from "@/entities/message/model/message.factory";
import {
  askExistingDocuments,
  type LifecycleWarning,
} from "@/features/chat/api/chat.api";
import { useDocumentQuestionFlow } from "./useDocumentQuestionFlow";

interface ChatOptions {
  chatClient: MaybeClient;
  documentClient: MaybeClient;
  activeConversation: Conversation;
  ensurePersistedConversation?: (seedTitle?: string) => Promise<Conversation>;
  addMessage: (message: Message, explicitConversationId?: string) => void;
  setSelectedDocuments: (documents: DocumentItem[]) => void;
  selectedFile: File | null;
  clearSelectedFile: () => void;
  transfers: TransferJournal;
}

function assistantErrorMessage(
  error: { message?: string },
  action = "completar la solicitud",
) {
  const reason = error?.message ? ` ${error.message}` : "";
  return `Lo siento, ahora no puedo ${action}.${reason} Inténtalo nuevamente en unos momentos.`;
}

function providerStatusMessage(status?: string): string | null {
  if (status === "not_configured") {
    return "El motor de respuestas de IA aún no está configurado en este espacio. Un administrador puede activarlo sin reiniciar el sistema; la búsqueda y la biblioteca siguen disponibles.";
  }
  if (status === "auth_error") {
    return "La credencial del motor de IA fue rechazada. Solicita a un administrador revisar o actualizar la configuración del servicio.";
  }
  if (status === "rate_limited") {
    return "El motor de IA alcanzó su límite temporal de solicitudes. Espera unos segundos y vuelve a intentarlo.";
  }
  return null;
}

export function useChat({
  chatClient,
  documentClient,
  activeConversation,
  ensurePersistedConversation,
  addMessage,
  setSelectedDocuments,
  selectedFile,
  clearSelectedFile,
  transfers,
}: ChatOptions) {
  const [question, setQuestion] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [lifecycleWarnings, setLifecycleWarnings] = useState<
    LifecycleWarning[]
  >([]);
  const abortRef = useRef<AbortController | null>(null);
  const documentQuestionFlow = useDocumentQuestionFlow({
    documentClient,
    conversationId: activeConversation?.isDraft
      ? undefined
      : activeConversation?.id,
    clearSelectedFile,
    transfers,
  });

  function selectedDocumentIds(
    baseDocuments: DocumentItem[] = activeConversation?.selectedDocuments || [],
    extraDocuments: DocumentItem[] = [],
  ) {
    const ids = [
      ...baseDocuments.map((document) => document.documentId),
      ...extraDocuments.map((document) => document.documentId),
    ];
    return [...new Set(ids.filter(Boolean))];
  }

  function attachDocumentsToConversation(
    documents: DocumentItem[],
    baseDocuments: DocumentItem[] = activeConversation?.selectedDocuments || [],
  ) {
    if (!documents.length || !setSelectedDocuments) return;
    setSelectedDocuments([...baseDocuments, ...documents]);
  }

  async function askExisting(
    cleanQuestion: string,
    sessionId: string,
    baseDocuments: DocumentItem[],
    extraDocuments: DocumentItem[] = [],
    signal?: AbortSignal,
  ) {
    if (!sessionId) return;
    const payload = await askExistingDocuments(chatClient, {
      question: cleanQuestion,
      sessionId,
      documentIds: selectedDocumentIds(baseDocuments, extraDocuments),
      signal,
    });

    setLifecycleWarnings(payload.lifecycleWarnings || []);
    const friendly = providerStatusMessage(payload.providerStatus);
    addMessage(
      createAssistantMessage(friendly || payload.answer, payload.sources || []),
      sessionId,
    );
  }

  async function uploadAndAsk(
    cleanQuestion: string,
    sessionId: string,
    baseDocuments: DocumentItem[],
    signal?: AbortSignal,
  ) {
    const document = await documentQuestionFlow.uploadAndWait(selectedFile!);
    attachDocumentsToConversation([document], baseDocuments);
    await askExisting(
      cleanQuestion,
      sessionId,
      baseDocuments,
      [document],
      signal,
    );
  }

  async function uploadOnly() {
    if (!selectedFile || isBusy) return;

    setIsBusy(true);

    try {
      const target = ensurePersistedConversation
        ? await ensurePersistedConversation(selectedFile.name)
        : activeConversation;
      const document = await documentQuestionFlow.uploadAndWait(selectedFile!);
      attachDocumentsToConversation([document], target.selectedDocuments || []);
      addMessage(
        createAssistantMessage(
          `Documento procesado: ${document.filename}. Ya puedes preguntarme sobre su contenido.`,
        ),
        target.id,
      );
    } catch (caughtError) {
      const error = toError(caughtError);
      addMessage(
        createAssistantMessage(
          assistantErrorMessage(error, "procesar el documento"),
        ),
      );
    } finally {
      setIsBusy(false);
    }
  }

  function stop() {
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  }

  async function submit() {
    const cleanQuestion = question.trim();
    if (!cleanQuestion || isBusy) return;

    const userText = selectedFile
      ? `${cleanQuestion}\n\nAdjunto: ${selectedFile.name}`
      : cleanQuestion;
    setQuestion("");
    setLifecycleWarnings([]);
    setIsBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const target = ensurePersistedConversation
        ? await ensurePersistedConversation(cleanQuestion)
        : activeConversation;
      const baseDocs = target.selectedDocuments || [];
      addMessage(createUserMessage(userText), target.id);

      if (selectedFile) {
        await uploadAndAsk(
          cleanQuestion,
          target.id,
          baseDocs,
          controller.signal,
        );
      } else {
        await askExisting(
          cleanQuestion,
          target.id,
          baseDocs,
          [],
          controller.signal,
        );
      }
    } catch (caughtError) {
      const error = toError(caughtError);
      if (error.name === "AbortError") {
        addMessage(
          createAssistantMessage("Generación detenida por el usuario."),
        );
      } else {
        addMessage(createAssistantMessage(assistantErrorMessage(error)));
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setIsBusy(false);
    }
  }

  async function regenerate(promptText: string) {
    const cleanQuestion = promptText.trim();
    if (!cleanQuestion || isBusy || !activeConversation?.id) return;
    setLifecycleWarnings([]);
    setIsBusy(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      await askExisting(
        cleanQuestion,
        activeConversation.id,
        activeConversation.selectedDocuments || [],
        [],
        controller.signal,
      );
    } catch (caughtError) {
      const error = toError(caughtError);
      if (error.name !== "AbortError") {
        addMessage(createAssistantMessage(assistantErrorMessage(error)));
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
      setIsBusy(false);
    }
  }

  function resetComposer() {
    stop();
    setQuestion("");
    setLifecycleWarnings([]);
    clearSelectedFile();
  }

  return {
    question,
    setQuestion,
    isBusy,
    lifecycleWarnings,
    clearLifecycleWarnings: () => setLifecycleWarnings([]),
    submit,
    stop,
    regenerate,
    uploadOnly,
    resetComposer,
  };
}
