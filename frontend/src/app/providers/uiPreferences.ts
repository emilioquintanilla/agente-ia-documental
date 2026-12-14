import {
  QUICK_PROMPTS,
  type QuickPromptItem,
} from "@/features/chat/config/quickPrompts.ts";

export type UiDensity = "comfortable" | "compact";
export type UiReadingSize = "sm" | "md" | "lg";

export interface UiPreferences {
  density: UiDensity;
  readingSize: UiReadingSize;
  greetingAlias: string;
  showGreetingByName: boolean;
  showStarterPills: boolean;
  showNotificationBadge: boolean;
}

export interface WorkspaceQuickPromptDraft {
  id: string;
  title: string;
  prompt: string;
}

export interface WorkspaceBranding {
  workspaceName: string;
  workspaceSubtitle: string;
  chatDisclaimer: string;
  quickPrompts: WorkspaceQuickPromptDraft[];
}

export const DEFAULT_UI_PREFERENCES: UiPreferences = {
  density: "comfortable",
  readingSize: "md",
  greetingAlias: "",
  showGreetingByName: true,
  showStarterPills: true,
  showNotificationBadge: true,
};

export const DEFAULT_CHAT_DISCLAIMER =
  "Respuestas generadas a partir de tus documentos autorizados. Verifica las citas antes de tomar decisiones críticas.";

export function buildDefaultWorkspaceBranding(): WorkspaceBranding {
  return {
    workspaceName: "",
    workspaceSubtitle: "",
    chatDisclaimer: DEFAULT_CHAT_DISCLAIMER,
    quickPrompts: QUICK_PROMPTS.map((item) => ({
      id: item.id,
      title: item.title,
      prompt: item.prompt,
    })),
  };
}

export function preferencesStorageKey(scope: string): string {
  return `krondocs.ui.prefs.v1:${scope || "default"}`;
}

export function workspaceBrandingStorageKey(tenantId: string): string {
  return `krondocs.workspace.branding.v1:${tenantId || "default"}`;
}

export function readUiPreferences(
  scope: string,
  storage: Pick<Storage, "getItem"> | null = typeof localStorage !== "undefined"
    ? localStorage
    : null,
): UiPreferences {
  if (!storage || !scope) return { ...DEFAULT_UI_PREFERENCES };
  try {
    const raw = storage.getItem(preferencesStorageKey(scope));
    if (!raw) return { ...DEFAULT_UI_PREFERENCES };
    const parsed = JSON.parse(raw) as Partial<UiPreferences>;
    return {
      density: parsed.density === "compact" ? "compact" : "comfortable",
      readingSize:
        parsed.readingSize === "sm" || parsed.readingSize === "lg"
          ? parsed.readingSize
          : "md",
      greetingAlias:
        typeof parsed.greetingAlias === "string"
          ? parsed.greetingAlias.slice(0, 60)
          : "",
      showGreetingByName: parsed.showGreetingByName !== false,
      showStarterPills: parsed.showStarterPills !== false,
      showNotificationBadge: parsed.showNotificationBadge !== false,
    };
  } catch {
    return { ...DEFAULT_UI_PREFERENCES };
  }
}

export function writeUiPreferences(
  scope: string,
  prefs: UiPreferences,
  storage: Pick<Storage, "setItem"> | null = typeof localStorage !== "undefined"
    ? localStorage
    : null,
): void {
  if (!storage || !scope) return;
  try {
    storage.setItem(preferencesStorageKey(scope), JSON.stringify(prefs));
  } catch {
    // Ignore storage quota or privacy-mode errors safely.
  }
}

export function readWorkspaceBranding(
  tenantId: string,
  storage: Pick<Storage, "getItem"> | null = typeof localStorage !== "undefined"
    ? localStorage
    : null,
): WorkspaceBranding {
  const defaults = buildDefaultWorkspaceBranding();
  if (!storage || !tenantId) return defaults;
  try {
    const raw = storage.getItem(workspaceBrandingStorageKey(tenantId));
    if (!raw) return defaults;
    const parsed = JSON.parse(raw) as Partial<WorkspaceBranding>;
    const normalizedPrompts =
      Array.isArray(parsed.quickPrompts) && parsed.quickPrompts.length === 4
        ? parsed.quickPrompts.map((item, idx) => {
            const fallback = defaults.quickPrompts[idx];
            return {
              id: fallback.id,
              title:
                typeof item?.title === "string" && item.title.trim()
                  ? item.title.trim().slice(0, 60)
                  : fallback.title,
              prompt:
                typeof item?.prompt === "string" && item.prompt.trim()
                  ? item.prompt.trim().slice(0, 260)
                  : fallback.prompt,
            };
          })
        : defaults.quickPrompts;

    return {
      workspaceName:
        typeof parsed.workspaceName === "string"
          ? parsed.workspaceName.slice(0, 80)
          : "",
      workspaceSubtitle:
        typeof parsed.workspaceSubtitle === "string"
          ? parsed.workspaceSubtitle.slice(0, 140)
          : "",
      chatDisclaimer:
        typeof parsed.chatDisclaimer === "string" &&
        parsed.chatDisclaimer.trim()
          ? parsed.chatDisclaimer.trim().slice(0, 240)
          : DEFAULT_CHAT_DISCLAIMER,
      quickPrompts: normalizedPrompts,
    };
  } catch {
    return defaults;
  }
}

export function writeWorkspaceBranding(
  tenantId: string,
  branding: WorkspaceBranding,
  storage: Pick<Storage, "setItem"> | null = typeof localStorage !== "undefined"
    ? localStorage
    : null,
): void {
  if (!storage || !tenantId) return;
  try {
    storage.setItem(
      workspaceBrandingStorageKey(tenantId),
      JSON.stringify(branding),
    );
  } catch {
    // Ignore storage errors safely.
  }
}

export function clearWorkspaceBranding(
  tenantId: string,
  storage: Pick<Storage, "removeItem"> | null = typeof localStorage !==
  "undefined"
    ? localStorage
    : null,
): void {
  if (!storage || !tenantId) return;
  try {
    storage.removeItem(workspaceBrandingStorageKey(tenantId));
  } catch {
    // Ignore storage errors safely.
  }
}

export function mergeQuickPromptsWithBranding(
  branding: WorkspaceBranding,
): QuickPromptItem[] {
  return QUICK_PROMPTS.map((base, index) => {
    const custom = branding.quickPrompts[index];
    if (!custom) return base;
    return {
      ...base,
      title: custom.title || base.title,
      prompt: custom.prompt || base.prompt,
    };
  });
}
