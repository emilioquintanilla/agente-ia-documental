import { useAuthContext } from "@/app/providers/AuthProvider.tsx";
import {
  buildDefaultWorkspaceBranding,
  clearWorkspaceBranding,
  DEFAULT_UI_PREFERENCES,
  mergeQuickPromptsWithBranding,
  readUiPreferences,
  readWorkspaceBranding,
  writeUiPreferences,
  writeWorkspaceBranding,
  type UiPreferences,
  type WorkspaceBranding,
} from "@/app/providers/uiPreferences.ts";
import type { QuickPromptItem } from "@/features/chat/config/quickPrompts.ts";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type PropsWithChildren,
} from "react";

export interface UiPreferencesContextValue {
  preferences: UiPreferences;
  updatePreferences: (patch: Partial<UiPreferences>) => void;
  resetPreferences: () => void;
  branding: WorkspaceBranding;
  effectiveQuickPrompts: QuickPromptItem[];
  updateBranding: (next: WorkspaceBranding) => void;
  resetBranding: () => void;
}

const UiPreferencesContext = createContext<UiPreferencesContextValue | null>(
  null,
);

export function UiPreferencesProvider({ children }: PropsWithChildren) {
  const { isAuthenticated, storageScope, currentUser } = useAuthContext();
  const activeTenantId = currentUser?.activeTenantId || "default";
  const prefScope = isAuthenticated ? storageScope : "";

  const [preferences, setPreferences] = useState<UiPreferences>(() =>
    readUiPreferences(prefScope),
  );
  const [branding, setBranding] = useState<WorkspaceBranding>(() =>
    readWorkspaceBranding(isAuthenticated ? activeTenantId : ""),
  );

  useEffect(() => {
    setPreferences(readUiPreferences(prefScope));
  }, [prefScope]);

  useEffect(() => {
    setBranding(readWorkspaceBranding(isAuthenticated ? activeTenantId : ""));
  }, [isAuthenticated, activeTenantId]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    document.documentElement.dataset.density = preferences.density;
    document.documentElement.dataset.readingSize = preferences.readingSize;
  }, [preferences.density, preferences.readingSize]);

  const updatePreferences = useCallback(
    (patch: Partial<UiPreferences>) => {
      setPreferences((current) => {
        const next = { ...current, ...patch };
        writeUiPreferences(prefScope, next);
        return next;
      });
    },
    [prefScope],
  );

  const resetPreferences = useCallback(() => {
    const next = { ...DEFAULT_UI_PREFERENCES };
    setPreferences(next);
    writeUiPreferences(prefScope, next);
  }, [prefScope]);

  const updateBranding = useCallback(
    (next: WorkspaceBranding) => {
      setBranding(next);
      writeWorkspaceBranding(activeTenantId, next);
    },
    [activeTenantId],
  );

  const resetBranding = useCallback(() => {
    clearWorkspaceBranding(activeTenantId);
    setBranding(buildDefaultWorkspaceBranding());
  }, [activeTenantId]);

  const effectiveQuickPrompts = useMemo(
    () => mergeQuickPromptsWithBranding(branding),
    [branding],
  );

  const value = useMemo<UiPreferencesContextValue>(
    () => ({
      preferences,
      updatePreferences,
      resetPreferences,
      branding,
      effectiveQuickPrompts,
      updateBranding,
      resetBranding,
    }),
    [
      preferences,
      updatePreferences,
      resetPreferences,
      branding,
      effectiveQuickPrompts,
      updateBranding,
      resetBranding,
    ],
  );

  return (
    <UiPreferencesContext.Provider value={value}>
      {children}
    </UiPreferencesContext.Provider>
  );
}

export function useUiPreferences(): UiPreferencesContextValue {
  const ctx = useContext(UiPreferencesContext);
  if (ctx) return ctx;
  const fallbackBranding = buildDefaultWorkspaceBranding();
  return {
    preferences: DEFAULT_UI_PREFERENCES,
    updatePreferences: () => {},
    resetPreferences: () => {},
    branding: fallbackBranding,
    effectiveQuickPrompts: mergeQuickPromptsWithBranding(fallbackBranding),
    updateBranding: () => {},
    resetBranding: () => {},
  };
}
