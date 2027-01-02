import {
  SUPPORTED_DOCUMENT_ACCEPT,
  SUPPORTED_DOCUMENT_FORMATS_LABEL,
} from "@/features/documents/lib/supported-formats.ts";
import {
  FileText,
  Mic,
  Plus,
  Send,
  Square,
  Trash2,
} from "@/shared/components/Icon";
import type { ChangeEvent, KeyboardEvent, ReactNode, RefObject } from "react";
import { useDictation } from "./useDictation.ts";

interface ComposerProps {
  fileInputRef: RefObject<HTMLInputElement | null>;
  isBusy: boolean;
  onClearFile: () => void;
  onFileChange: (event: ChangeEvent<HTMLInputElement>) => void;
  onOpenFilePicker: () => void;
  onQuestionChange: (question: string) => void;
  onSubmit: () => void;
  onUploadOnly: () => void;
  question: string;
  scopeControl?: ReactNode;
  selectedFile: File | null;
  isStarterState?: boolean;
  disclaimer?: string;
  onDictate: (transcript: string) => void;
  canAttach?: boolean;
  onStop?: () => void;
}

export function ChatComposer({
  fileInputRef,
  isBusy,
  onClearFile,
  onFileChange,
  onOpenFilePicker,
  onQuestionChange,
  onSubmit,
  onUploadOnly,
  question,
  scopeControl,
  selectedFile,
  isStarterState = false,
  disclaimer,
  onDictate,
  canAttach = true,
  onStop,
}: ComposerProps) {
  const dictation = useDictation(onDictate);
  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (
      event.key === "Enter" &&
      !event.shiftKey &&
      !event.nativeEvent.isComposing
    ) {
      event.preventDefault();
      onSubmit();
    }
  }
  return (
    <footer className={`composer ${isStarterState ? "starter-composer" : ""}`}>
      {scopeControl}
      {selectedFile && (
        <div className="attachment-bar" role="status" aria-live="polite">
          <FileText size={16} aria-hidden="true" />
          <span>
            {isBusy
              ? `Convirtiendo e indexando ${selectedFile.name}…`
              : selectedFile.name}
          </span>
          <button
            type="button"
            className="mini-action"
            onClick={onUploadOnly}
            disabled={isBusy}
          >
            {isBusy ? "Procesando…" : "Procesar"}
          </button>
          <button
            type="button"
            onClick={onClearFile}
            disabled={isBusy}
            aria-label="Quitar archivo"
          >
            <Trash2 size={15} />
          </button>
        </div>
      )}
      <div className="composer-box">
        {canAttach && (
          <button
            className="attach-button"
            type="button"
            onClick={onOpenFilePicker}
            disabled={isBusy}
            aria-label="Adjuntar documento"
            title={`Adjuntar documento (${SUPPORTED_DOCUMENT_FORMATS_LABEL})`}
          >
            <Plus size={20} />
          </button>
        )}
        <textarea
          aria-label="Pregunta documental"
          aria-describedby="composer-help"
          value={question}
          onChange={(event) => onQuestionChange(event.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={
            selectedFile
              ? "Pregunta sobre el documento adjunto…"
              : "Pregunta sobre tus documentos…"
          }
        />
        {dictation.supported && (
          <button
            className="mic-button"
            type="button"
            aria-label={
              dictation.listening ? "Detener dictado" : "Dictar por voz"
            }
            aria-pressed={dictation.listening}
            disabled={isBusy}
            onClick={dictation.toggle}
          >
            {dictation.listening ? <Square size={17} /> : <Mic size={19} />}
          </button>
        )}
        {isBusy && onStop ? (
          <button
            className="send-button"
            type="button"
            onClick={onStop}
            aria-label="Detener respuesta"
            title="Detener generación"
          >
            <Square size={16} />
          </button>
        ) : (
          <button
            className="send-button"
            type="button"
            onClick={onSubmit}
            disabled={isBusy || !question.trim()}
            aria-label="Enviar pregunta"
          >
            <Send size={18} />
          </button>
        )}
      </div>
      <p className="composer-help" id="composer-help">
        {disclaimer
          ? `${disclaimer} · Formatos: ${SUPPORTED_DOCUMENT_FORMATS_LABEL}.`
          : `Enter para enviar · Mayús + Enter para una nueva línea · Formatos: ${SUPPORTED_DOCUMENT_FORMATS_LABEL}. Comprueba las fuentes de cada respuesta.`}
      </p>
      {dictation.error && (
        <p role="alert" className="composer-help">
          {dictation.error}
        </p>
      )}
      <input
        ref={fileInputRef}
        className="hidden-file"
        aria-label="Archivo adjunto"
        type="file"
        accept={SUPPORTED_DOCUMENT_ACCEPT}
        onChange={onFileChange}
      />
    </footer>
  );
}
