import assert from "node:assert/strict";
import test from "node:test";
import {
  buildDefaultWorkspaceBranding,
  DEFAULT_CHAT_DISCLAIMER,
  DEFAULT_UI_PREFERENCES,
  mergeQuickPromptsWithBranding,
  readUiPreferences,
  readWorkspaceBranding,
  writeUiPreferences,
  writeWorkspaceBranding,
} from "../src/app/providers/uiPreferences.ts";
import {
  AUDIT_FILTER_OPTIONS,
  formatAuditActionLabel,
  formatAuditResourceLabel,
  formatLocalAuditDate,
  summarizeAuditMetadata,
} from "../src/features/audit-logs/lib/auditLabels.ts";
import {
  computeEffectivePermissionLabels,
  filterTemplatePermissions,
  formatTenantRoleLabel,
  PERMISSION_CATEGORIES,
  PERMISSION_LABELS,
  ROLE_TEMPLATES,
} from "../src/features/tenant-admin/lib/roleTemplates.ts";
import {
  computeFloatingPosition,
  isScrollEventInsideElement,
} from "../src/shared/components/FloatingPortal/floatingPosition.ts";

function makeMemoryStorage() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(key, String(value));
    },
    removeItem(key) {
      store.delete(key);
    },
  };
}

test("computeFloatingPosition flips vertically when bottom overflows and clamps horizontally", () => {
  const flipped = computeFloatingPosition({
    anchor: { top: 660, bottom: 700, left: 320, right: 360, width: 40, height: 40 },
    menuWidth: 240,
    menuHeight: 220,
    viewportWidth: 390,
    viewportHeight: 720,
    placement: "bottom-end",
    offset: 8,
  });

  assert.equal(flipped.resolvedPlacement, "top-end");
  assert.ok(flipped.top >= 12);
  assert.ok(flipped.left >= 12);
  assert.ok(flipped.left + 240 <= 390 - 12);
});

test("isScrollEventInsideElement preserves internal scroll inside floating menus", () => {
  const childNode = { id: "list-item" };
  const externalNode = { id: "window-body" };
  const portalEl = {
    contains(target) {
      return target === portalEl || target === childNode;
    },
  };

  assert.equal(isScrollEventInsideElement(portalEl, portalEl), true);
  assert.equal(isScrollEventInsideElement(childNode, portalEl), true);
  assert.equal(isScrollEventInsideElement(externalNode, portalEl), false);
  assert.equal(isScrollEventInsideElement(null, portalEl), false);
});

test("UiPreferences and WorkspaceBranding isolate per tenant and degrade safely on corrupted JSON", () => {
  const storage = makeMemoryStorage();

  writeUiPreferences(
    "tenant-a:user-1",
    {
      ...DEFAULT_UI_PREFERENCES,
      density: "compact",
      readingSize: "lg",
      greetingAlias: "Equipo Legal",
    },
    storage,
  );

  const loadedPrefs = readUiPreferences("tenant-a:user-1", storage);
  assert.equal(loadedPrefs.density, "compact");
  assert.equal(loadedPrefs.readingSize, "lg");
  assert.equal(loadedPrefs.greetingAlias, "Equipo Legal");

  // Corrupted storage falls back cleanly to defaults
  storage.setItem("krondocs.ui.prefs.v1:tenant-b:user-2", "{not-json");
  assert.deepEqual(
    readUiPreferences("tenant-b:user-2", storage),
    DEFAULT_UI_PREFERENCES,
  );

  const defaultBranding = buildDefaultWorkspaceBranding();
  assert.equal(defaultBranding.chatDisclaimer, DEFAULT_CHAT_DISCLAIMER);
  assert.equal(defaultBranding.quickPrompts.length, 4);

  const customBranding = {
    workspaceName: "Espacio Operaciones",
    workspaceSubtitle: "Manuales vigentes y procedimientos verificables.",
    chatDisclaimer: "Uso interno restringido.",
    quickPrompts: defaultBranding.quickPrompts.map((item, idx) =>
      idx === 0
        ? { ...item, title: "Resumen ejecutivo", prompt: "Genera un resumen ejecutivo." }
        : item,
    ),
  };
  writeWorkspaceBranding("tenant-alpha", customBranding, storage);

  assert.equal(
    readWorkspaceBranding("tenant-alpha", storage).workspaceName,
    "Espacio Operaciones",
  );
  assert.equal(
    readWorkspaceBranding("tenant-beta", storage).workspaceName,
    "",
  );

  const mergedPrompts = mergeQuickPromptsWithBranding(
    readWorkspaceBranding("tenant-alpha", storage),
  );
  assert.equal(mergedPrompts[0].title, "Resumen ejecutivo");
  assert.equal(mergedPrompts.length, 4);
});

test("roleTemplates define 4 permission categories and 4 preset templates filtered by allowed options", () => {
  assert.equal(PERMISSION_CATEGORIES.length, 4);
  assert.equal(ROLE_TEMPLATES.length, 4);
  assert.deepEqual(
    ROLE_TEMPLATES.map((t) => t.label),
    ["Lector", "Editor Documental", "Auditor", "Administrador"],
  );

  const allowed = ["view_documents", "download_documents", "use_chat"];
  const adminPreset = ROLE_TEMPLATES.find((t) => t.id === "admin");
  assert.ok(adminPreset);
  assert.deepEqual(filterTemplatePermissions(adminPreset, allowed), allowed);
});

test("auditLabels translate actions, resources, dates, and structured metadata cleanly", () => {
  assert.ok(AUDIT_FILTER_OPTIONS.length >= 6);
  assert.equal(
    formatAuditActionLabel("ai_settings_write"),
    "Actualización de configuración IA",
  );
  assert.equal(
    formatAuditActionLabel("DOCUMENT_LIFECYCLE_UPDATED"),
    "Cambio de vigencia",
  );
  assert.equal(formatAuditResourceLabel("tenant_integration"), "Integración IA");

  const formattedDate = formatLocalAuditDate("2026-12-14T15:30:00Z");
  assert.match(formattedDate.utc, /2026-12-14 15:30:00 UTC/);
  assert.ok(formattedDate.local.length > 4);

  assert.equal(
    summarizeAuditMetadata({
      previous_filename: "Documento_A.pdf",
      new_filename: "Documento_B.pdf",
    }),
    "Documento_A.pdf → Documento_B.pdf",
  );
  assert.equal(
    formatAuditActionLabel("tenant_user_password_reset"),
    "Restablecimiento asistido de contraseña",
  );
});

test("role labels, Registrar conformidad permission, and effective permissions compute in natural Spanish", () => {
  assert.equal(PERMISSION_LABELS.sign_documents, "Registrar conformidad");
  assert.equal(
    formatTenantRoleLabel("TENANT_ADMIN"),
    "Administrador de organización",
  );
  assert.equal(formatTenantRoleLabel("LEADER"), "Líder de área");
  assert.equal(formatTenantRoleLabel("USER"), "Usuario");

  const effective = computeEffectivePermissionLabels(
    "USER",
    ["grp-aud"],
    [
      {
        groupId: "grp-aud",
        permissions: ["view_audit_logs", "sign_documents"],
      },
      {
        groupId: "grp-other",
        permissions: ["manage_ai_settings"],
      },
    ],
  );
  assert.ok(effective.includes("Registrar conformidad"));
  assert.ok(effective.includes("Ver auditoría de seguridad"));
  assert.ok(!effective.includes("Configurar motor IA y conversión"));
});
