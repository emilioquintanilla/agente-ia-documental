export type QuickPromptIcon = "summary" | "obligations" | "steps" | "compare";

export interface QuickPromptItem {
  id: string;
  title: string;
  description: string;
  prompt: string;
  icon: QuickPromptIcon;
}

/**
 * Cápsulas compactas de arranque rápido mostradas en el estado inicial del chat.
 */
export const QUICK_PROMPTS: readonly QuickPromptItem[] = [
  {
    id: "summary",
    title: "Resumir un documento",
    description: "Sintetiza ideas clave y conclusiones con citas.",
    prompt: "Resume los puntos principales de mis documentos.",
    icon: "summary",
  },
  {
    id: "obligations",
    title: "Identificar obligaciones",
    description: "Extrae plazos, compromisos y responsables.",
    prompt: "¿Cuáles son los plazos y obligaciones de estos documentos?",
    icon: "obligations",
  },
  {
    id: "steps",
    title: "Pasos y requisitos",
    description: "Lista el procedimiento vigente y documentos exigidos.",
    prompt:
      "Enumera paso a paso los requisitos y el procedimiento vigente según mis documentos.",
    icon: "steps",
  },
  {
    id: "compare",
    title: "Comparar documentos",
    description: "Contrasta condiciones, criterios o vigencias en una tabla.",
    prompt:
      "Compara las condiciones, montos o criterios principales entre mis documentos citando cada fuente.",
    icon: "compare",
  },
] as const;
