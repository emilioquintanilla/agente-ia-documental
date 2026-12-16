import { SUPPORTED_DOCUMENT_FORMATS_LABEL } from "@/features/documents/lib/supported-formats.ts";
import { ModalDialog } from "@/shared/components/ModalDialog.tsx";
import {
  BookOpenCheck,
  CheckCircle2,
  FileCheck2,
  ShieldCheck,
  X,
} from "@/shared/components/Icon";
import { useEffect, useState } from "react";

export function QuickGuideModal() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener("krondocs:open-quick-guide", onOpen);
    return () => {
      window.removeEventListener("krondocs:open-quick-guide", onOpen);
    };
  }, []);

  if (!open) return null;

  return (
    <div className="document-preview-backdrop" role="presentation">
      <ModalDialog
        className="utility-modal"
        aria-label="Guía rápida y Confianza"
        onClose={() => setOpen(false)}
      >
        <header className="utility-modal-header">
          <div className="utility-modal-title">
            <BookOpenCheck size={18} aria-hidden="true" />
            <h3>Guía rápida y Confianza</h3>
          </div>
          <button
            type="button"
            className="icon-action-button"
            onClick={() => setOpen(false)}
            aria-label="Cerrar guía rápida"
          >
            <X size={18} />
          </button>
        </header>
        <div className="quick-guide-body">
          <div className="quick-guide-item">
            <ShieldCheck size={18} aria-hidden="true" />
            <div>
              <strong>Respuestas respaldadas en evidencia</strong>
              <p>
                Cada cita numérica enlaza directamente al fragmento exacto del
                documento autorizado. Si la biblioteca no cubre tu consulta, el
                asistente te lo indicará sin inventar datos.
              </p>
            </div>
          </div>
          <div className="quick-guide-item">
            <CheckCircle2 size={18} aria-hidden="true" />
            <div>
              <strong>Control de vigencia documental</strong>
              <p>
                En modo global («Todos los documentos vigentes»), el chat
                consulta exclusivamente versiones vigentes. Puedes seleccionar
                borradores u obsoletos desde Documentos para revisión o
                auditoría con aviso visible.
              </p>
            </div>
          </div>
          <div className="quick-guide-item">
            <FileCheck2 size={18} aria-hidden="true" />
            <div>
              <strong>Formatos y trazabilidad</strong>
              <p>
                Formatos admitidos: {SUPPORTED_DOCUMENT_FORMATS_LABEL}. Los
                archivos originales permanecen intactos para descarga y
                auditoría.
              </p>
            </div>
          </div>
        </div>
      </ModalDialog>
    </div>
  );
}
