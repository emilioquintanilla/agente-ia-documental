import { appRoutes } from "@/app/router/routes.ts";
import { ModalDialog } from "@/shared/components/ModalDialog.tsx";
import { Search } from "@/shared/components/Icon";
import { useDeferredValue, useEffect, useMemo, useState } from "react";

export interface CommandItem {
  id: string;
  label: string;
  description: string;
  route: string;
  keywords: string;
}

export function buildCommandItems(permissions: {
  canUseChat: boolean;
  canUseIntegrations: boolean;
  canAdmin: boolean;
  canManageAiSettings: boolean;
}): CommandItem[] {
  const items: CommandItem[] = [];
  if (permissions.canUseChat) {
    items.push(
      {
        id: "chat",
        label: "Chat documental",
        description:
          "Consultar documentos vigentes con respuestas respaldadas por citas",
        route: appRoutes.chat,
        keywords: "chat preguntas citas documentos asistente",
      },
      {
        id: "studio",
        label: "Knowledge Studio",
        description:
          "Resúmenes ejecutivos, informes estructurados y tablas comparativas",
        route: appRoutes.studio,
        keywords: "studio informes resumenes entregables tablas",
      },
    );
  }
  items.push(
    {
      id: "documents",
      label: "Biblioteca de documentos",
      description: "Subir, buscar, organizar carpetas y previsualizar archivos",
      route: appRoutes.documents,
      keywords: "documentos biblioteca subir pdf docx xlsx pptx buscar",
    },
    {
      id: "assignments",
      label: "Asignaciones y conformidad",
      description: "Revisar, aprobar y registrar conformidad sobre documentos",
      route: appRoutes.documentAssignments,
      keywords: "asignaciones conformidad aprobaciones revision",
    },
    {
      id: "profile",
      label: "Ajustes · Perfil institucional",
      description: "Datos de cuenta, avatar, permisos y seguridad",
      route: appRoutes.profile,
      keywords: "ajustes perfil cuenta avatar contraseña seguridad",
    },
    {
      id: "settings-appearance",
      label: "Ajustes · Apariencia y lectura",
      description: "Tema oscuro/claro, densidad y tamaño de texto",
      route: appRoutes.settingsAppearance,
      keywords: "tema oscuro claro densidad lectura fuente apariencia",
    },
    {
      id: "settings-privacy",
      label: "Privacidad y soberanía",
      description: "Conversión local, citas verificables y aislamiento",
      route: appRoutes.settingsPrivacy,
      keywords: "privacidad confianza soberania citas seguridad",
    },
    {
      id: "settings-usage",
      label: "Uso y capacidad del espacio",
      description: "Conteo de documentos vigentes, borradores y formatos",
      route: appRoutes.settingsUsage,
      keywords: "uso capacidad documentos vigentes borradores limites",
    },
  );
  if (permissions.canUseIntegrations) {
    items.push({
      id: "applications",
      label: "Conectores e importación",
      description: "Google Drive y colecciones ZIP/Markdown",
      route: appRoutes.applications,
      keywords: "conectores aplicaciones drive importacion zip markdown",
    });
  }
  if (permissions.canManageAiSettings) {
    items.push({
      id: "settings-ai",
      label: "Motor IA y conversión",
      description: "Proveedor de generación y nivel de conversión local",
      route: appRoutes.settingsAi,
      keywords: "ia ollama groq mineru ocr modelos api key proveedor",
    });
  }
  if (permissions.canAdmin) {
    items.push(
      {
        id: "admin",
        label: "Organización y áreas",
        description: "Administrar organizaciones y estructura de áreas",
        route: appRoutes.admin,
        keywords: "admin organizacion empresas tenants areas",
      },
      {
        id: "admin-users",
        label: "Usuarios, grupos y roles",
        description: "Alta de cuentas, plantillas de rol y permisos",
        route: appRoutes.adminUsers,
        keywords: "usuarios grupos roles permisos plantillas rbac",
      },
      {
        id: "audit",
        label: "Auditoría de seguridad",
        description: "Bitácora de cambios críticos y exportación CSV",
        route: appRoutes.auditLogs,
        keywords: "auditoria logs seguridad csv eventos",
      },
      {
        id: "workspace-branding",
        label: "Personalización del espacio",
        description: "Nombre visible, aviso del chat y accesos rápidos",
        route: appRoutes.settingsWorkspace,
        keywords: "personalizacion espacio branding prompts aviso chat",
      },
    );
  }
  return items;
}

export function CommandPalette({
  onNavigate,
  canUseChat,
  canUseIntegrations,
  canAdmin,
  canManageAiSettings,
}: {
  onNavigate: (route: string) => void;
  canUseChat: boolean;
  canUseIntegrations: boolean;
  canAdmin: boolean;
  canManageAiSettings: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const deferredQuery = useDeferredValue(query);
  const [selectedIndex, setSelectedIndex] = useState(0);

  const allItems = useMemo(
    () =>
      buildCommandItems({
        canUseChat,
        canUseIntegrations,
        canAdmin,
        canManageAiSettings,
      }),
    [canUseChat, canUseIntegrations, canAdmin, canManageAiSettings],
  );

  const filtered = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase();
    if (!q) return allItems;
    return allItems.filter(
      (item) =>
        item.label.toLowerCase().includes(q) ||
        item.description.toLowerCase().includes(q) ||
        item.keywords.includes(q),
    );
  }, [allItems, deferredQuery]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setOpen((prev) => !prev);
        setQuery("");
        setSelectedIndex(0);
      }
    };
    const onOpenPalette = () => {
      setOpen(true);
      setQuery("");
      setSelectedIndex(0);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("krondocs:open-command-palette", onOpenPalette);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener(
        "krondocs:open-command-palette",
        onOpenPalette,
      );
    };
  }, []);

  if (!open) return null;

  const activeIdx = Math.min(selectedIndex, Math.max(0, filtered.length - 1));

  const choose = (item: CommandItem) => {
    setOpen(false);
    setQuery("");
    onNavigate(item.route);
  };

  return (
    <div className="document-preview-backdrop" role="presentation">
      <ModalDialog
        className="command-palette-modal"
        aria-label="Paleta de comandos rápidos"
        onClose={() => setOpen(false)}
      >
        <div className="command-palette-search">
          <Search size={16} aria-hidden="true" />
          <input
            type="search"
            autoFocus
            placeholder="Ir a vista o acción… (Ctrl+K)"
            aria-label="Buscar vista o comando"
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setSelectedIndex(0);
            }}
            onKeyDown={(event) => {
              if (event.key === "ArrowDown") {
                event.preventDefault();
                setSelectedIndex((prev) =>
                  filtered.length ? (prev + 1) % filtered.length : 0,
                );
              } else if (event.key === "ArrowUp") {
                event.preventDefault();
                setSelectedIndex((prev) =>
                  filtered.length
                    ? (prev - 1 + filtered.length) % filtered.length
                    : 0,
                );
              } else if (event.key === "Enter" && filtered[activeIdx]) {
                event.preventDefault();
                choose(filtered[activeIdx]);
              }
            }}
          />
        </div>
        <ul className="command-palette-list" role="listbox">
          {filtered.length === 0 ? (
            <li className="command-palette-empty">
              Sin resultados para &ldquo;{query}&rdquo;.
            </li>
          ) : (
            filtered.map((item, idx) => (
              <li key={item.id} role="option" aria-selected={idx === activeIdx}>
                <button
                  type="button"
                  className={`command-palette-item ${idx === activeIdx ? "is-active" : ""}`.trim()}
                  onClick={() => choose(item)}
                >
                  <strong>{item.label}</strong>
                  <span>{item.description}</span>
                </button>
              </li>
            ))
          )}
        </ul>
        <div className="command-palette-footer" aria-hidden="true">
          <span>KronDocs · Navegación rápida</span>
          <span>
            <kbd>↑</kbd> <kbd>↓</kbd> mover · <kbd>Enter</kbd> abrir ·{" "}
            <kbd>Esc</kbd> cerrar
          </span>
        </div>
      </ModalDialog>
    </div>
  );
}
