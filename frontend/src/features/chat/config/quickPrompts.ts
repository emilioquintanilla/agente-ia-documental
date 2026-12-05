export type QuickPromptIcon =
  "summary" | "obligations" | "sources" | "steps" | "exceptions" | "compare";

export interface QuickPromptItem {
  id: string;
  title: string;
  description: string;
  prompt: string;
  icon: QuickPromptIcon;
}

/**
 * Accesos rápidos por tarea mostrados en el estado inicial vacío del chat.
 * Puedes editar títulos, descripciones o consultas directamente aquí sin modificar
 * los componentes React.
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
    id: "sources",
    title: "Consultar con fuentes",
    description: "Ubica un dato puntual citando documento y sección.",
    prompt: "Busca la información relevante e indica sus fuentes.",
    icon: "sources",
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
    id: "exceptions",
    title: "Verificar excepciones",
    description: "Detecta restricciones, exclusiones y casos de escalado.",
    prompt:
      "¿Qué excepciones, restricciones o riesgos se indican en la documentación vigente?",
    icon: "exceptions",
  },
  {
    id: "compare",
    title: "Comparar condiciones",
    description: "Contrasta montos, vigencias o criterios entre archivos.",
    prompt:
      "Compara las condiciones, montos o criterios principales entre mis documentos citando cada fuente.",
    icon: "compare",
  },
] as const;
