import { ModalDialog } from "@/shared/components/ModalDialog.tsx";
import { Keyboard, X } from "@/shared/components/Icon";
import { useEffect, useState } from "react";

export function isShortcutsTriggerKey(event: {
  ctrlKey?: boolean;
  metaKey?: boolean;
  shiftKey?: boolean;
  key?: string;
  code?: string;
}): boolean {
  if (!(event.ctrlKey || event.metaKey)) return false;
  if (event.key === "/") return true;
  if (event.code === "Slash") return true;
  // Spanish ISO keyboard layouts emit "/" via Shift+7
  if (event.shiftKey && event.code === "Digit7") return true;
  return false;
}

const SHORTCUT_ITEMS = [
  {
    keys: ["Ctrl", "K"],
    description: "Abrir paleta de comandos y búsqueda rápida de vistas",
  },
  {
    keys: ["Ctrl", "/"],
    description: "Mostrar u ocultar esta guía de atajos de teclado",
  },
  {
    keys: ["Enter"],
    description: "Enviar pregunta desde el compositor del chat",
  },
  {
    keys: ["Mayús", "Enter"],
    description: "Insertar un salto de línea en el compositor del chat",
  },
  {
    keys: ["Esc"],
    description: "Cerrar diálogos, menús desplegables o el cajón móvil",
  },
] as const;

export function ShortcutsModal() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (isShortcutsTriggerKey(event)) {
        event.preventDefault();
        setOpen((prev) => !prev);
      }
    };
    const onOpen = () => setOpen(true);

    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("krondocs:open-shortcuts-modal", onOpen);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("krondocs:open-shortcuts-modal", onOpen);
    };
  }, []);

  if (!open) return null;

  return (
    <div className="document-preview-backdrop" role="presentation">
      <ModalDialog
        className="utility-modal"
        aria-label="Atajos de teclado"
        onClose={() => setOpen(false)}
      >
        <header className="utility-modal-header">
          <div className="utility-modal-title">
            <Keyboard size={18} aria-hidden="true" />
            <h3>Atajos de teclado</h3>
          </div>
          <button
            type="button"
            className="icon-action-button"
            onClick={() => setOpen(false)}
            aria-label="Cerrar atajos de teclado"
          >
            <X size={18} />
          </button>
        </header>
        <ul className="shortcuts-list">
          {SHORTCUT_ITEMS.map((item) => (
            <li key={item.description} className="shortcuts-row">
              <span>{item.description}</span>
              <span className="shortcuts-keys">
                {item.keys.map((key) => (
                  <kbd key={key}>{key}</kbd>
                ))}
              </span>
            </li>
          ))}
        </ul>
      </ModalDialog>
    </div>
  );
}
