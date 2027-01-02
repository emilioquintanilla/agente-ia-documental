import {
  getDocumentParserSettings,
  patchDocumentParserSettings,
  type DocumentParserSettings,
  type DocumentParserTier,
} from "@/features/settings-ai/api/settings-ai.api.ts";
import type { MaybeClient } from "@/shared/api/types.ts";
import { Button } from "@/shared/components/Button/Button.tsx";
import { toError } from "@/shared/lib/errors.ts";
import { FileCog, Lock } from "@/shared/components/Icon";
import { useCallback, useEffect, useState } from "react";

interface DocumentParserPanelProps {
  authClient: MaybeClient;
  onNotice: (message: string | null) => void;
  onError: (message: string | null) => void;
}

export function DocumentParserPanel({
  authClient,
  onNotice,
  onError,
}: DocumentParserPanelProps) {
  const [settings, setSettings] = useState<DocumentParserSettings | null>(null);
  const [selectedTier, setSelectedTier] = useState<DocumentParserTier>("flash");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const loadParserSettings = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      try {
        const data = await getDocumentParserSettings(authClient, { signal });
        if (signal?.aborted) return;
        setSettings(data);
        setSelectedTier(data.tier);
      } catch (caught) {
        if (
          signal?.aborted ||
          (caught instanceof Error && caught.name === "AbortError")
        ) {
          return;
        }
        onError(
          toError(caught).message ||
            "No se pudo cargar la configuración de conversión documental.",
        );
      } finally {
        if (!signal?.aborted) {
          setLoading(false);
        }
      }
    },
    [authClient, onError],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadParserSettings(controller.signal);
    return () => controller.abort();
  }, [loadParserSettings]);

  async function handleSave(event: React.FormEvent) {
    event.preventDefault();
    if (!settings) return;
    setSaving(true);
    onError(null);
    onNotice(null);
    try {
      const updated = await patchDocumentParserSettings(
        authClient,
        selectedTier,
      );
      setSettings(updated);
      setSelectedTier(updated.tier);
      const labelMap: Record<string, string> = {
        flash: "Rápido",
        basic: "Equilibrado (OCR y tablas)",
        standard: "Máxima precisión",
      };
      onNotice(
        `Nivel de conversión documental actualizado a «${labelMap[updated.tier] || updated.tier}» (100 % local).`,
      );
    } catch (caught) {
      onError(
        toError(caught).message ||
          "No se pudo guardar el nivel de conversión documental.",
      );
    } finally {
      setSaving(false);
    }
  }

  if (loading || !settings) {
    return null;
  }

  const tierLabels: Record<string, string> = {
    flash: "Rápido",
    basic: "Equilibrado (OCR y tablas)",
    standard: "Máxima precisión",
  };

  return (
    <section
      className="settings-ai-card settings-ai-parser-card"
      aria-labelledby="document-parser-heading"
    >
      <div className="settings-ai-card-title">
        <FileCog size={18} aria-hidden="true" />
        <h2 id="document-parser-heading">
          Procesamiento de documentos (Conversión PDF / Office)
        </h2>
      </div>

      <p className="settings-ai-meta">
        Convierte localmente archivos PDF, Word, Excel y PowerPoint a texto
        estructurado sin enviar documentos a servidores externos. Los archivos
        de Office usan siempre el modo Rápido y los archivos Markdown o texto
        plano se indexan directamente.
      </p>

      <form onSubmit={handleSave} className="settings-ai-form">
        <fieldset
          className="settings-ai-parser-fieldset"
          disabled={saving}
          aria-label="Nivel de conversión PDF"
        >
          <legend className="sr-only">Nivel de conversión de documentos</legend>
          <div className="settings-ai-parser-options">
            {settings.options.map((option) => {
              const isSelected = selectedTier === option.id;
              const isLocked = !option.available;
              return (
                <label
                  key={option.id}
                  htmlFor={`parser-tier-${option.id}`}
                  className={`settings-ai-parser-option ${isSelected ? "is-selected" : ""} ${isLocked ? "is-locked" : ""}`.trim()}
                >
                  <div className="settings-ai-parser-option-header">
                    <input
                      id={`parser-tier-${option.id}`}
                      type="radio"
                      name="document-parser-tier"
                      value={option.id}
                      checked={isSelected}
                      disabled={isLocked || saving}
                      onChange={() => setSelectedTier(option.id)}
                    />
                    <strong>{option.label}</strong>
                    {isLocked && (
                      <span className="settings-ai-parser-lock-badge">
                        <Lock size={12} aria-hidden="true" />
                        Requiere mayor capacidad de servidor
                      </span>
                    )}
                  </div>
                  <span className="settings-ai-parser-option-desc">
                    {option.description}
                  </span>
                  {isLocked && option.locked_reason && (
                    <span className="settings-ai-parser-lock-note">
                      {option.locked_reason.replace(
                        /DOCUMENT_PARSER_MAX_TIER\s*=?\s*/gi,
                        "capacidad configurada del servidor ",
                      )}
                    </span>
                  )}
                </label>
              );
            })}
          </div>
        </fieldset>

        <div className="settings-ai-actions">
          <Button
            type="submit"
            variant="primary"
            disabled={saving || selectedTier === settings.tier}
          >
            {saving ? "Guardando nivel…" : "Guardar nivel de conversión"}
          </Button>
          <span className="settings-ai-meta">
            Capacidad máxima habilitada:{" "}
            <strong>
              {tierLabels[settings.max_tier] || settings.max_tier}
            </strong>{" "}
            · Nivel activo:{" "}
            <strong>{tierLabels[settings.tier] || settings.tier}</strong>
          </span>
        </div>
      </form>
    </section>
  );
}
