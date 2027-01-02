import {
  ConversationsProvider,
  useConversationsContext,
} from "@/app/providers/ConversationsProvider.tsx";
import { NotificationsProvider } from "@/app/providers/NotificationsProvider.tsx";
import {
  UiCapabilitiesProvider,
  useUiCapabilities,
} from "@/app/providers/UiCapabilitiesProvider.tsx";
import { UiPreferencesProvider } from "@/app/providers/UiPreferencesProvider.tsx";
import { LoginPage } from "@/pages/LoginPage/LoginPage.tsx";
import { ErrorBoundary } from "@/shared/components/ErrorBoundary.tsx";
import { PageState } from "@/shared/components/PageState.tsx";
import { CommandPalette } from "@/widgets/CommandPalette/CommandPalette.tsx";
import { NotificationsBell } from "@/widgets/NotificationsBell/NotificationsBell.tsx";
import { QuickGuideModal } from "@/widgets/QuickGuideModal/QuickGuideModal.tsx";
import { ShortcutsModal } from "@/widgets/ShortcutsModal/ShortcutsModal.tsx";
import { Eye } from "@/shared/components/Icon";
import { lazy, Suspense, useEffect } from "react";
import { useAuthContext } from "./providers/AuthProvider";
import { appRoutes } from "./router/routes";
import { useAppRouter } from "./router/useAppRouter.ts";

const ApplicationsPage = lazy(() =>
  import("@/pages/ApplicationsPage/ApplicationsPage.tsx").then((module) => ({
    default: module.ApplicationsPage,
  })),
);
const AdminPage = lazy(() =>
  import("@/pages/AdminPage/AdminPage.tsx").then((module) => ({
    default: module.AdminPage,
  })),
);
const ChatPage = lazy(() =>
  import("@/pages/ChatPage/ChatPage.tsx").then((module) => ({
    default: module.ChatPage,
  })),
);
const DocumentSearchPage = lazy(() =>
  import("@/pages/DocumentSearchPage/DocumentSearchPage.tsx").then(
    (module) => ({ default: module.DocumentSearchPage }),
  ),
);
const ProfilePage = lazy(() =>
  import("@/pages/ProfilePage/ProfilePage.tsx").then((module) => ({
    default: module.ProfilePage,
  })),
);
const SettingsPage = lazy(() =>
  import("@/pages/SettingsPage/SettingsPage.tsx").then((module) => ({
    default: module.SettingsPage,
  })),
);
const SettingsAIPage = lazy(() =>
  import("@/pages/SettingsAIPage/SettingsAIPage.tsx").then((module) => ({
    default: module.SettingsAIPage,
  })),
);
const StudioPage = lazy(() =>
  import("@/pages/StudioPage/StudioPage.tsx").then((module) => ({
    default: module.StudioPage,
  })),
);
const AuditLogsPage = lazy(() =>
  import("@/pages/AuditLogsPage/AuditLogsPage.tsx").then((module) => ({
    default: module.AuditLogsPage,
  })),
);

const SETTINGS_SECTION_ROUTES = new Set<string>([
  appRoutes.settingsPermissions,
  appRoutes.settingsSecurity,
  appRoutes.settingsAppearance,
  appRoutes.settingsAssistant,
  appRoutes.settingsShortcuts,
  appRoutes.settingsPrivacy,
  appRoutes.settingsUsage,
  appRoutes.settingsHistory,
  appRoutes.settingsGuide,
  appRoutes.settingsAbout,
  appRoutes.settingsWorkspace,
]);

export function App() {
  return (
    <Suspense fallback={<PageState title="Cargando página…" loading />}>
      <AppGate />
    </Suspense>
  );
}

function AppGate() {
  const { isAuthenticated } = useAuthContext();
  const { route, navigate } = useAppRouter();

  useEffect(() => {
    if (isAuthenticated && route === appRoutes.login) {
      navigate(appRoutes.chat, true);
    } else if (!isAuthenticated && route !== appRoutes.login) {
      navigate(appRoutes.login, true);
    }
  }, [isAuthenticated, route, navigate]);

  if (!isAuthenticated) return <LoginPage />;

  return (
    <UiCapabilitiesProvider>
      <UiPreferencesProvider>
        <ConversationsProvider>
          <NotificationsProvider>
            <AuthenticatedApp route={route} navigate={navigate} />
          </NotificationsProvider>
        </ConversationsProvider>
      </UiPreferencesProvider>
    </UiCapabilitiesProvider>
  );
}

function AuthenticatedApp({
  route,
  navigate,
}: {
  route: string;
  navigate: (nextRoute: string, replace?: boolean) => void;
}) {
  const capabilities = useUiCapabilities();
  const conversationsContext = useConversationsContext();
  const {
    canUseChat,
    canUseIntegrations,
    canAdmin,
    canManageAiSettings,
    showAdminSection,
  } = capabilities;

  const isAdminSettingsRoute =
    route === appRoutes.admin ||
    route === appRoutes.adminUsers ||
    route === appRoutes.auditLogs ||
    route === appRoutes.settingsWorkspace;

  const deniedAdminSettings =
    (isAdminSettingsRoute && (!canAdmin || !showAdminSection)) ||
    (route === appRoutes.settingsAi &&
      (!canManageAiSettings || !showAdminSection));

  const deniedChat =
    (route === appRoutes.chat || route === appRoutes.studio) && !canUseChat;
  const deniedIntegrations =
    (route === appRoutes.applications ||
      route === appRoutes.googleDriveApplication) &&
    !canUseIntegrations;

  const denied = deniedAdminSettings || deniedChat || deniedIntegrations;

  useEffect(() => {
    if (deniedAdminSettings || deniedIntegrations) {
      navigate(appRoutes.profile, true);
    } else if (deniedChat) {
      navigate(appRoutes.documents, true);
    }
  }, [deniedAdminSettings, deniedIntegrations, deniedChat, navigate]);

  useEffect(() => {
    if (route === appRoutes.settings) {
      navigate(appRoutes.profile, true);
    }
  }, [route, navigate]);

  useEffect(() => {
    const onQuickNewChat = () => {
      if (!canUseChat) return;
      void conversationsContext?.createNewConversation();
      navigate(appRoutes.chat);
    };
    window.addEventListener("krondocs:quick-new-chat", onQuickNewChat);
    return () =>
      window.removeEventListener("krondocs:quick-new-chat", onQuickNewChat);
  }, [canUseChat, conversationsContext, navigate]);

  if (denied || route === appRoutes.settings) return null;

  let pageNode = <ChatPage onNavigate={navigate} />;

  if (
    route === appRoutes.documents ||
    route === appRoutes.documentAssignments ||
    route === appRoutes.documentManaged ||
    route === appRoutes.documentNotifications ||
    route === appRoutes.documentFolders ||
    route === appRoutes.documentFavorites
  ) {
    pageNode = <DocumentSearchPage activeView={route} onNavigate={navigate} />;
  } else if (
    route === appRoutes.applications ||
    route === appRoutes.googleDriveApplication
  ) {
    pageNode = <ApplicationsPage activeView={route} onNavigate={navigate} />;
  } else if (route === appRoutes.profile) {
    pageNode = <ProfilePage onNavigate={navigate} />;
  } else if (route === appRoutes.admin || route === appRoutes.adminUsers) {
    pageNode = (
      <AdminPage
        initialSection={
          route === appRoutes.adminUsers ? "users" : "organization"
        }
        onNavigate={navigate}
      />
    );
  } else if (route === appRoutes.settingsAi) {
    pageNode = <SettingsAIPage onNavigate={navigate} />;
  } else if (route === appRoutes.studio) {
    pageNode = <StudioPage onNavigate={navigate} />;
  } else if (route === appRoutes.auditLogs) {
    pageNode = <AuditLogsPage onNavigate={navigate} />;
  } else if (SETTINGS_SECTION_ROUTES.has(route)) {
    pageNode = <SettingsPage activeRoute={route} onNavigate={navigate} />;
  }

  return (
    <ErrorBoundary resetKey={route}>
      <div
        className={`app-shell-frame ${capabilities.simulatingUserView ? "has-simulation-ribbon" : ""}`.trim()}
      >
        {capabilities.simulatingUserView && (
          <div className="simulation-ribbon" role="status" aria-live="polite">
            <span className="simulation-ribbon-copy">
              <Eye size={14} aria-hidden="true" />
              <span>Viendo como: Usuario estándar</span>
            </span>
            <button
              type="button"
              className="simulation-ribbon-exit"
              onClick={capabilities.exitUserViewSimulation}
            >
              Volver a vista administrador
            </button>
          </div>
        )}
        {pageNode}
      </div>
      <NotificationsBell variant="mobile-host" onNavigate={navigate} />
      <CommandPalette
        onNavigate={navigate}
        canUseChat={Boolean(canUseChat)}
        canUseIntegrations={Boolean(canUseIntegrations)}
        canAdmin={Boolean(canAdmin && showAdminSection)}
        canManageAiSettings={Boolean(canManageAiSettings && showAdminSection)}
      />
      <ShortcutsModal />
      <QuickGuideModal />
    </ErrorBoundary>
  );
}
