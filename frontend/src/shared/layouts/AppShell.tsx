import { IconButton } from "@/shared/components/IconButton/IconButton.tsx";
import { ModalDialog } from "@/shared/components/ModalDialog.tsx";
import { useMediaQuery } from "@/shared/hooks/useMediaQuery.ts";
import { Menu, Plus } from "lucide-react";
import type { PropsWithChildren, ReactNode } from "react";
import { useEffect } from "react";

export function AppShell({
  sidebarOpen,
  sidebar,
  children,
  onSidebarChange,
  pageTitle = "KronDocs",
  onNavigate,
}: PropsWithChildren<{
  sidebarOpen: boolean;
  sidebar: ReactNode;
  onSidebarChange: (open: boolean) => void;
  pageTitle?: string;
  onNavigate?: (route: string) => void;
}>) {
  const mobile = useMediaQuery("(max-width: 767px)");

  useEffect(() => {
    const main = document.getElementById("main-content");
    main?.focus({ preventScroll: true });
  }, []);

  function handleMobileNewChat() {
    window.dispatchEvent(new CustomEvent("krondocs:quick-new-chat"));
  }

  return (
    <div className={`app-shell ${sidebarOpen ? "" : "sidebar-collapsed"}`}>
      <a className="skip-link" href="#main-content">
        Saltar al contenido
      </a>
      {mobile ? (
        <>
          <div className="mobile-topbar">
            <IconButton
              className="workspace-menu"
              aria-label="Abrir navegación"
              aria-expanded={sidebarOpen}
              aria-controls={sidebarOpen ? "mobile-navigation" : undefined}
              onClick={() => onSidebarChange(true)}
            >
              <Menu size={20} />
            </IconButton>
            <span className="mobile-topbar-title">{pageTitle}</span>
            {onNavigate ? (
              <IconButton
                className="mobile-new-chat-btn"
                aria-label="Nuevo chat"
                title="Nuevo chat"
                onClick={handleMobileNewChat}
              >
                <Plus size={18} />
              </IconButton>
            ) : (
              <span className="mobile-topbar-spacer" aria-hidden="true" />
            )}
          </div>
          {sidebarOpen && (
            <ModalDialog
              className="navigation-drawer"
              id="mobile-navigation"
              aria-label="Navegación principal"
              onClose={() => onSidebarChange(false)}
            >
              {sidebar}
            </ModalDialog>
          )}
        </>
      ) : (
        sidebar
      )}
      {children}
    </div>
  );
}
