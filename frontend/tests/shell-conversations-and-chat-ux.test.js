import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath, URL } from "node:url";
import react from "@vitejs/plugin-react";
import { createServer } from "vite";

async function withViteServer(run) {
  const server = await createServer({
    configFile: false,
    plugins: [react()],
    resolve: {
      alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) },
    },
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, hmr: false },
    appType: "custom",
  });
  try {
    return await run(server);
  } finally {
    await server.close();
  }
}

test("PR #23: groupConversationsByDate groups into Hoy, Últimos 7 días and Anteriores while excluding drafts and empty Nuevo chat", async () => {
  await withViteServer(async (server) => {
    const factory = await server.ssrLoadModule(
      "/src/entities/conversation/model/conversation.factory.ts",
    );
    const grouping = await server.ssrLoadModule(
      "/src/features/conversations/lib/groupConversations.ts",
    );

    const now = new Date(2026, 5, 15, 14, 0, 0);
    const dayMs = 24 * 60 * 60 * 1000;

    const draft = factory.createDraftConversation();
    const legacyGreeting = {
      id: "g-1",
      role: "assistant",
      content: "Soy KronDocs. ¿En qué puedo ayudarte hoy?",
    };
    const emptyPersisted = {
      id: "empty-1",
      title: "Nuevo chat",
      updatedAt: now.getTime(),
      messages: [],
      selectedDocuments: [],
    };
    const legacyEmptyPersisted = {
      id: "empty-2",
      title: "Nuevo chat",
      updatedAt: now.getTime(),
      messages: [legacyGreeting],
      selectedDocuments: [],
    };
    const todayChat = {
      id: "chat-today",
      title: "Resumen de Documento_A",
      updatedAt: now.getTime() - 1000,
      messages: [{ id: "m-1", role: "user", content: "Resumen" }],
      selectedDocuments: [],
    };
    const weekChat = {
      id: "chat-week",
      title: "Revisión de Manual_B",
      updatedAt: now.getTime() - 3 * dayMs,
      messages: [{ id: "m-2", role: "user", content: "Detalle" }],
      selectedDocuments: [],
    };
    const olderChat = {
      id: "chat-older",
      title: "Consulta de Procedimiento_C",
      updatedAt: now.getTime() - 14 * dayMs,
      messages: [{ id: "m-3", role: "user", content: "Pasos" }],
      selectedDocuments: [],
    };

    assert.equal(grouping.isVisibleRecentConversation(draft), false);
    assert.equal(grouping.isVisibleRecentConversation(emptyPersisted), false);
    assert.equal(
      grouping.isVisibleRecentConversation(legacyEmptyPersisted),
      false,
    );
    assert.equal(grouping.isVisibleRecentConversation(todayChat), true);

    const groups = grouping.groupConversationsByDate(
      [
        olderChat,
        draft,
        emptyPersisted,
        legacyEmptyPersisted,
        todayChat,
        weekChat,
      ],
      now,
    );
    assert.deepEqual(
      groups.map((group) => [group.key, group.label, group.items.map((c) => c.id)]),
      [
        ["today", "Hoy", ["chat-today"]],
        ["week", "Últimos 7 días", ["chat-week"]],
        ["older", "Anteriores", ["chat-older"]],
      ],
    );
  });
});

test("PR #23: buildPersonalizedGreeting uses natural first name and skips rigid ALL-CAPS or handle usernames", async () => {
  await withViteServer(async (server) => {
    const mod = await server.ssrLoadModule("/src/features/chat/lib/greeting.ts");

    assert.equal(
      mod.buildPersonalizedGreeting(
        { username: "handle01", firstName: "carlos" },
        null,
        new Date(2026, 5, 15, 9, 30),
      ),
      "Buenos días, Carlos",
    );

    assert.equal(
      mod.buildPersonalizedGreeting(
        { username: "USERHANDLE", displayName: "USERHANDLE" },
        { additional_info: { full_name: "Ana Sofía López" } },
        new Date(2026, 5, 15, 15, 0),
      ),
      "Buenas tardes, Ana",
    );

    assert.equal(
      mod.buildPersonalizedGreeting(
        { username: "USERHANDLE", displayName: "USERHANDLE" },
        null,
        new Date(2026, 5, 15, 21, 0),
      ),
      "Buenas noches",
    );

    assert.equal(
      mod.extractGreetingFirstName(
        { username: "admin_01", displayName: "admin_01" },
        null,
      ),
      "",
    );
  });
});

test("PR #23: computeUiCapabilities derives role badges and hides admin controls when simulating user view", async () => {
  await withViteServer(async (server) => {
    const mod = await server.ssrLoadModule(
      "/src/app/providers/uiCapabilities.ts",
    );

    const superAdminUser = {
      id: 1,
      username: "admin-synthetic",
      isSuperuser: true,
      activeTenantRole: "TENANT_ADMIN",
      permissions: ["use_chat", "manage_ai_settings"],
    };

    const normalCap = mod.computeUiCapabilities(superAdminUser, null, false);
    assert.equal(normalCap.roleLabel, "SuperAdmin");
    assert.equal(normalCap.effectiveRoleLabel, "SuperAdmin");
    assert.equal(normalCap.canSimulateUserView, true);
    assert.equal(normalCap.canAdmin, true);
    assert.equal(normalCap.canManageAiSettings, true);
    assert.equal(normalCap.showAdminSection, true);

    const simulatedCap = mod.computeUiCapabilities(superAdminUser, null, true);
    assert.equal(simulatedCap.simulatingUserView, true);
    assert.equal(simulatedCap.effectiveRoleLabel, "Usuario");
    assert.equal(simulatedCap.canSimulateUserView, true);
    assert.equal(simulatedCap.canAdmin, false);
    assert.equal(simulatedCap.canManageAiSettings, false);
    assert.equal(simulatedCap.showAdminSection, false);
    assert.equal(simulatedCap.canUseChat, true);

    const regularUser = {
      id: 2,
      username: "user-synthetic",
      isSuperuser: false,
      activeTenantRole: "USER",
      permissions: ["use_chat"],
    };
    const regularCap = mod.computeUiCapabilities(regularUser, null, true);
    assert.equal(regularCap.roleLabel, "Usuario");
    assert.equal(regularCap.canSimulateUserView, false);
    assert.equal(regularCap.simulatingUserView, false);
    assert.equal(regularCap.showAdminSection, false);
  });
});

test("PR #23: isShortcutsTriggerKey supports Slash, '/', and Spanish ISO Shift+7", async () => {
  await withViteServer(async (server) => {
    const mod = await server.ssrLoadModule(
      "/src/widgets/ShortcutsModal/ShortcutsModal.tsx",
    );

    assert.equal(
      mod.isShortcutsTriggerKey({ ctrlKey: true, key: "/", code: "Slash" }),
      true,
    );
    assert.equal(
      mod.isShortcutsTriggerKey({ metaKey: true, key: "-", code: "Slash" }),
      true,
    );
    assert.equal(
      mod.isShortcutsTriggerKey({
        ctrlKey: true,
        shiftKey: true,
        key: "/",
        code: "Digit7",
      }),
      true,
    );
    assert.equal(
      mod.isShortcutsTriggerKey({
        ctrlKey: true,
        shiftKey: true,
        key: "7",
        code: "Digit7",
      }),
      true,
    );
    assert.equal(
      mod.isShortcutsTriggerKey({ ctrlKey: false, key: "/", code: "Slash" }),
      false,
    );
    assert.equal(
      mod.isShortcutsTriggerKey({ ctrlKey: true, key: "k", code: "KeyK" }),
      false,
    );
  });
});
