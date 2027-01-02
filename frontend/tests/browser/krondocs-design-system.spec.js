import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { normalizeAuthUser } from "../../src/entities/auth/model/auth.user.ts";

const identity = {
  id: 123,
  username: "ana.martinez",
  display_name: "Ana Martínez",
  is_superuser: true,
  active_tenant_id: "tenant-demo",
  active_role: "TENANT_ADMIN",
  active_permissions: ["*"],
  tenant_memberships: [
    {
      tenant_id: "tenant-demo",
      tenant_name: "Empresa de prueba",
      role: "TENANT_ADMIN",
      permissions: ["*"],
    },
  ],
};

async function setupKronDocsMocks(page, { theme = null } = {}) {
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));

  await page.addInitScript(
    ({ user, raw, initialTheme }) => {
      const names = [
        "AUTH",
        "PROFILE",
        "RAG_CHAT",
        "RAG_DOCUMENT",
        "DOCUMENT_SEARCH",
        "DOCUMENT_ACCESS",
        "DOCUMENT_LIBRARY",
        "DOCUMENT_TRANSFER",
        "DOCUMENT_EXPORT",
        "GOOGLE_DRIVE_IMPORT",
        "CONVERSATION",
        "KNOWLEDGE_STUDIO",
        "AGENT_ORCHESTRATOR",
      ];
      window.__BLANDSKRON_CONFIG__ = Object.fromEntries(
        names.map((name) => [
          `VITE_${name}_BASE_URL`,
          `${location.origin}/test-api`,
        ]),
      );
      if (initialTheme) {
        localStorage.setItem("krondocs:theme", initialTheme);
      } else {
        localStorage.removeItem("krondocs:theme");
        localStorage.removeItem("blandskron:theme");
      }
      localStorage.setItem(
        "blandskron.auth",
        JSON.stringify({
          user,
          access: `synthetic.${btoa(JSON.stringify(raw))}.synthetic`,
          refresh: "synthetic-refresh",
          username: "ana.martinez",
          sessionId: "11111111-1111-1111-1111-111111111111",
        }),
      );
    },
    { user: normalizeAuthUser(identity), raw: identity, initialTheme: theme },
  );

  await page.route("**/test-api/**", async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body) => route.fulfill({ json: body });
    const pageOf = (items) => ({
      items,
      limit: 50,
      offset: 0,
      has_more: false,
    });
    if (path.endsWith("/me/")) return json(identity);
    if (path.endsWith("/profile"))
      return json({
        profile_id: "profile-demo",
        user_id: "123",
        version: 1,
        email: "ana@example.com",
        phone_number: null,
        profile_picture_url: null,
        additional_info: { full_name: "Ana Martínez" },
      });
    if (path.endsWith("/conversations")) {
      return json([
        {
          conversation_id: "conv-1",
          title: "Consulta normativa",
        },
      ]);
    }
    if (path.endsWith("/messages")) {
      return json([
        {
          message_id: "m-1",
          role: "user",
          content: "¿Cuál es la vigencia?",
        },
        {
          message_id: "m-2",
          role: "assistant",
          content: "La vigencia es hasta **2027-06-30** [Fuente 1].",
          sources: [
            {
              document_id: "doc-1",
              filename: "Contrato.pdf",
              chunk_index: 0,
              similarity: 0.95,
              content: "Vigencia hasta 2027-06-30.",
            },
          ],
        },
      ]);
    }
    if (path.includes("/conversations/") && path.endsWith("/documents")) {
      return json({ document_ids: [] });
    }
    if (path.endsWith("/agents/capabilities")) {
      return json({
        agents_enabled: true,
        code_mode_enabled: true,
        templates: [],
      });
    }
    if (path.endsWith("/agents/runs")) return json({ items: [] });
    if (path.endsWith("/agents/quota"))
      return json({ tokens_used: 0, tokens_limit: 10000 });
    if (path.endsWith("/documents/search"))
      return json({ items: [], total: 0, limit: 20, offset: 0 });
    if (
      [
        "/library/recent",
        "/library/favorites",
        "/folders",
        "/transfers",
        "/documents/assigned-to-me",
        "/documents/managed-by-me",
        "/documents/notifications",
      ].some((suffix) => path.endsWith(suffix))
    ) {
      return json(pageOf([]));
    }
    if (path.endsWith("/library/markers")) return json([]);
    if (path.endsWith("/google-drive/connection"))
      return json({ connected: false, enabled: false, version: 0 });
    return json({});
  });

  return errors;
}

test("KronDocs defaults to dark mode, loads SVG brand isotipo, switches themes, and supports editorial reading mode", async ({
  page,
}) => {
  const errors = await setupKronDocsMocks(page, { theme: null });
  await page.goto("/");

  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(page.locator("html")).toHaveAttribute(
    "data-theme-preference",
    "dark",
  );
  await expect(page).toHaveTitle(/KronDocs$/);

  const brandLoaded = await page
    .locator(".sidebar .brand-symbol-img")
    .evaluate((img) => img.complete && img.naturalWidth > 0);
  expect(brandLoaded).toBe(true);

  await expect(page.locator(".chat.starter-state")).toBeVisible();
  await page
    .getByRole("button", { name: "Consulta normativa", exact: true })
    .click();

  const editorialBtn = page.getByRole("button", { name: "Lectura" });
  await expect(editorialBtn).toBeVisible();
  await editorialBtn.click();
  await expect(editorialBtn).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".message-text.reading-mode-serif")).toBeVisible();

  await page.locator(".sidebar-account").click();
  await page.getByRole("button", { name: "Claro", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "light");

  await page.getByRole("button", { name: "Sistema", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute(
    "data-theme-preference",
    "system",
  );
  // Allow 180ms theme color transitions to settle before axe-core contrast scan.
  await page.waitForTimeout(260);

  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axe.violations).toEqual([]);
  expect(errors).toEqual([]);
});

test("Document assignments view passes WCAG 2.2 AA in dark mode", async ({
  page,
}) => {
  const errors = await setupKronDocsMocks(page, { theme: "dark" });
  await page.goto("/documents/assignments");
  await expect(page.locator("main")).toBeVisible();
  const axe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(axe.violations).toEqual([]);
  expect(errors).toEqual([]);
});

test("Studio hides static code demos and Assignments enforces reject reason and auditable conformity with WCAG 2.2 AA", async ({
  page,
}) => {
  const errors = await setupKronDocsMocks(page, { theme: "light" });
  let lastRejectBody = null;
  let lastSignBody = null;

  await page.route("**/test-api/api/v1/documents/assigned-to-me*", (route) =>
    route.fulfill({
      json: {
        items: [
          {
            assignment_id: "asg-1",
            document_id: "doc-11112222",
            tenant_id: "tenant-1",
            assigned_to_user_id: "123",
            assigned_by_user_id: "99",
            status: "PENDING",
            allow_download: false,
            metadata: {},
          },
          {
            assignment_id: "asg-2",
            document_id: "doc-33334444",
            tenant_id: "tenant-1",
            assigned_to_user_id: "123",
            assigned_by_user_id: "99",
            status: "APPROVED",
            allow_download: false,
            metadata: {},
          },
        ],
        limit: 50,
        offset: 0,
        has_more: false,
      },
    }),
  );
  await page.route("**/test-api/api/v1/documents/assignments/asg-1/reject", async (route) => {
    lastRejectBody = route.request().postDataJSON();
    await route.fulfill({
      json: {
        assignment_id: "asg-1",
        document_id: "doc-11112222",
        tenant_id: "tenant-1",
        assigned_to_user_id: "123",
        assigned_by_user_id: "99",
        status: "REJECTED",
        rejection_reason: lastRejectBody?.reason || "",
        allow_download: false,
        metadata: {},
      },
    });
  });
  await page.route("**/test-api/api/v1/documents/assignments/asg-2/sign", async (route) => {
    lastSignBody = route.request().postDataJSON();
    await route.fulfill({
      json: {
        assignment_id: "asg-2",
        document_id: "doc-33334444",
        tenant_id: "tenant-1",
        assigned_to_user_id: "123",
        assigned_by_user_id: "99",
        status: "SIGNED",
        signature_value: lastSignBody?.signature_value || "",
        signed_at: "2027-01-01T12:00:00Z",
        allow_download: false,
        metadata: {},
      },
    });
  });
  await page.route("**/test-api/api/v1/studio/**", (route) =>
    route.fulfill({ json: { items: [], total: 0 } }),
  );

  // 1. Studio deliverables tab must not show static technical code demos
  await page.goto("/studio");
  await expect(page.getByRole("heading", { name: "Knowledge Studio" })).toBeVisible();
  await expect(page.locator("body")).not.toContainText("vector_repository_pgvector.py");

  // 2. Assignments: reject modal enforces required reason (>= 5 chars)
  await page.goto("/documents/assignments");
  await page.getByRole("button", { name: "Rechazar" }).first().click();
  const rejectDialog = page.getByRole("dialog", { name: /Documento doc-1111/i });
  await expect(rejectDialog).toBeVisible();
  await rejectDialog.getByRole("button", { name: "Confirmar rechazo" }).click();
  await expect(rejectDialog.getByRole("alert")).toContainText("Debes indicar el motivo");

  await rejectDialog.locator("textarea").fill("  Falta actualizar anexo 2  ");
  const rejectAxe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(rejectAxe.violations).toEqual([]);
  await rejectDialog.getByRole("button", { name: "Confirmar rechazo" }).click();
  expect(lastRejectBody).toEqual({ reason: "Falta actualizar anexo 2" });

  // 3. Conformity modal available on APPROVED assignment and passes WCAG 2.2 AA + 320px mobile
  const conformityButtons = page.getByRole("button", { name: "Registrar conformidad" });
  await expect(conformityButtons).toHaveCount(2);
  await conformityButtons.nth(1).click();
  const conformityDialog = page.getByRole("dialog", { name: /Documento doc-3333/i });
  await expect(conformityDialog).toContainText("conformidad interna auditable");

  const conformityAxe = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
    .analyze();
  expect(conformityAxe.violations).toEqual([]);

  await page.setViewportSize({ width: 320, height: 700 });
  const overflow320 = await page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
  );
  expect(overflow320).toBe(false);

  await page.setViewportSize({ width: 1280, height: 800 });
  await conformityDialog.getByRole("button", { name: "Confirmar conformidad" }).click();
  expect(lastSignBody?.signature_value).toBeTruthy();
  expect(errors).toEqual([]);
});

test("PasswordRecovery handles no-SMTP, fragment cleanup, confirm flow, WCAG 2.2 AA light/dark and 320px/390px", async ({
  page,
}) => {
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));

  let smtpConfigured = false;
  let confirmResponseMode = "invalid";
  let lastConfirmBody = null;

  await page.addInitScript(() => {
    window.__BLANDSKRON_CONFIG__ = {
      VITE_AUTH_BASE_URL: `${location.origin}/test-api`,
    };
  });

  await page.route("**/test-api/api/users/setup-status/", (route) =>
    route.fulfill({
      json: {
        needs_setup: false,
        google_login_enabled: false,
        google_client_id: null,
        smtp_configured: smtpConfigured,
      },
    }),
  );

  await page.route("**/test-api/api/users/password-reset/request/", (route) =>
    route.fulfill({
      status: 202,
      json: {
        status: "accepted",
        detail:
          "Si el correo corresponde a una cuenta activa, enviamos instrucciones de recuperación.",
      },
    }),
  );

  await page.route("**/test-api/api/users/password-reset/confirm/", async (route) => {
    lastConfirmBody = route.request().postDataJSON();
    if (confirmResponseMode === "invalid") {
      await route.fulfill({
        status: 400,
        json: {
          code: "INVALID_LINK",
          detail: "El enlace de recuperación no es válido o venció.",
        },
      });
      return;
    }
    await route.fulfill({
      status: 200,
      json: {
        status: "password_updated",
        detail: "Contraseña actualizada correctamente.",
      },
    });
  });

  // 1. No-SMTP fallback
  await page.goto("/login");
  await page.getByRole("button", { name: "¿Olvidaste tu contraseña?" }).click();
  await expect(page.getByRole("heading", { name: "Recuperar acceso" })).toBeVisible();
  await expect(page.locator("body")).toContainText("servidor de correo (SMTP)");
  await expect(page.getByRole("textbox", { name: "Correo electrónico" })).toHaveCount(0);
  await page.getByRole("button", { name: "Volver a iniciar sesión" }).click();
  await expect(page.getByRole("heading", { name: "Bienvenido de nuevo" })).toBeVisible();

  // 2. SMTP enabled: request reset + WCAG 2.2 AA light & dark + 320px/390px
  smtpConfigured = true;
  await page.reload();
  await page.getByRole("button", { name: "¿Olvidaste tu contraseña?" }).click();
  await page.getByLabel("Correo electrónico").fill("usuario@example.com");
  await page.getByRole("button", { name: "Enviar enlace de recuperación" }).click();
  await expect(page.getByRole("status")).toContainText("instrucciones de recuperación");

  for (const theme of ["light", "dark"]) {
    await page.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, theme);
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axe.violations).toEqual([]);
  }

  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 740 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
  }
  await page.setViewportSize({ width: 1280, height: 800 });

  // 3. Fragment-based confirm flow: hash is stripped immediately & survives StrictMode
  await page.goto("/login#uid=MTI&token=abc-tok");
  await expect(page.getByRole("heading", { name: "Definir nueva contraseña" })).toBeVisible();
  const currentHash = await page.evaluate(() => window.location.hash);
  expect(currentHash).toBe("");

  await page.getByLabel("Nueva contraseña (mínimo 8 caracteres)").fill("ClaveSegura!2027");
  await page.getByLabel("Confirmar nueva contraseña").fill("OtraClave!2027");
  await page.getByRole("button", { name: "Guardar nueva contraseña" }).click();
  await expect(page.getByRole("alert")).toContainText("Las contraseñas no coinciden");

  await page.getByLabel("Confirmar nueva contraseña").fill("ClaveSegura!2027");
  await page.getByRole("button", { name: "Guardar nueva contraseña" }).click();
  await expect(page.getByRole("alert")).toContainText("no es válido o ya venció");
  await expect(page.getByRole("button", { name: "Solicitar otro enlace" })).toBeVisible();

  confirmResponseMode = "ok";
  await page.getByRole("button", { name: "Guardar nueva contraseña" }).click();
  await expect(page.getByRole("status")).toContainText("Contraseña actualizada correctamente");
  expect(lastConfirmBody).toEqual({
    uid: "MTI",
    token: "abc-tok",
    new_password: "ClaveSegura!2027",
  });

  await page.getByRole("button", { name: "Volver a iniciar sesión" }).click();
  await expect(page.getByRole("heading", { name: "Bienvenido de nuevo" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("Admin user directory supports KPIs, filters, ManageUserModal, assisted reset, readable Audit chip, WCAG 2.2 AA light/dark and 320px/390px", async ({
  page,
}) => {
  const errors = await setupKronDocsMocks(page, { theme: "light" });
  let lastManagePayload = null;
  let lastResetPayload = null;
  let lastAuditQuery = "";

  await page.route("**/test-api/api/users/tenants/", (route) =>
    route.fulfill({
      json: [{ tenant_id: "tenant-demo", name: "Empresa de prueba", status: "ACTIVE" }],
    }),
  );
  await page.route("**/test-api/api/users/crud/", (route) =>
    route.fulfill({
      json: [
        {
          id: 123,
          username: "ana.martinez",
          email: "ana@example.test",
          first_name: "Ana",
          last_name: "Martínez",
          is_active: true,
          is_superuser: true,
          date_joined: "2026-10-01T10:00:00Z",
          last_login: "2027-01-01T15:00:00Z",
        },
        {
          id: 200,
          username: "sofia.gomez",
          email: "sofia@example.test",
          first_name: "Sofía",
          last_name: "Gómez",
          is_active: true,
          is_superuser: false,
          date_joined: "2026-11-01T10:00:00Z",
          last_login: null,
        },
        {
          id: 201,
          username: "mario.inactivo",
          email: "mario@example.test",
          first_name: "Mario",
          last_name: "Ruiz",
          is_active: false,
          is_superuser: false,
          date_joined: "2026-09-01T10:00:00Z",
          last_login: null,
        },
      ],
    }),
  );
  await page.route("**/test-api/api/users/tenant-areas/", (route) =>
    route.fulfill({
      json: [{ area_id: "area-ops", tenant: "tenant-demo", name: "Operaciones" }],
    }),
  );
  await page.route("**/test-api/api/users/tenant-groups/", (route) =>
    route.fulfill({
      json: [
        {
          group_id: "grp-editores",
          tenant: "tenant-demo",
          name: "Editores",
          description: "Edición documental",
          permission_codes: ["view_documents", "sign_documents"],
        },
      ],
    }),
  );
  await page.route("**/test-api/api/users/tenant-memberships/", (route) =>
    route.fulfill({
      json: [
        {
          membership_id: "mem-123",
          tenant: "tenant-demo",
          user_id: "123",
          area: "area-ops",
          area_name: "Operaciones",
          role: "TENANT_ADMIN",
          status: "ACTIVE",
        },
        {
          membership_id: "mem-200",
          tenant: "tenant-demo",
          user_id: "200",
          area: "area-ops",
          area_name: "Operaciones",
          role: "USER",
          status: "ACTIVE",
        },
        {
          membership_id: "mem-201",
          tenant: "tenant-demo",
          user_id: "201",
          area: null,
          area_name: null,
          role: "LEADER",
          status: "INACTIVE",
        },
      ],
    }),
  );
  await page.route("**/test-api/api/users/tenant-user-groups/", (route) =>
    route.fulfill({
      json: [
        {
          user_group_id: "ug-1",
          tenant: "tenant-demo",
          user_id: "200",
          group: "grp-editores",
          group_name: "Editores",
        },
      ],
    }),
  );
  await page.route("**/test-api/api/users/tenant-memberships/mem-200/manage/", async (route) => {
    lastManagePayload = route.request().postDataJSON();
    await route.fulfill({
      json: {
        membership: {
          membership_id: "mem-200",
          tenant: "tenant-demo",
          user_id: "200",
          role: lastManagePayload.role || "USER",
          status: lastManagePayload.is_active === false ? "INACTIVE" : "ACTIVE",
        },
        group_ids: lastManagePayload.group_ids || [],
      },
    });
  });
  await page.route(
    "**/test-api/api/users/tenant-memberships/mem-200/reset-password/",
    async (route) => {
      lastResetPayload = route.request().postDataJSON();
      await route.fulfill({
        json: { status: "password_updated", detail: "Contraseña restablecida correctamente." },
      });
    },
  );
  await page.route("**/test-api/api/audit-logs/*", async (route) => {
    lastAuditQuery = new URL(route.request().url()).search;
    await route.fulfill({
      json: {
        total: 1,
        limit: 50,
        offset: 0,
        items: [
          {
            audit_id: "aud-1",
            tenant_id: "tenant-demo",
            actor_user_id: "123",
            action: "tenant_user_updated",
            resource_type: "user",
            resource_id: "200",
            target_user_id: "200",
            metadata: { role: "LEADER" },
            created_at: "2027-01-01T16:00:00Z",
          },
        ],
      },
    });
  });

  await page.goto("/admin/users");
  await expect(page.getByRole("heading", { name: "Directorio de usuarios" })).toBeVisible();
  // No raw TENANT_ADMIN/USER codes shown in directory
  const directory = page.getByLabel("Directorio de usuarios");
  await expect(directory).not.toContainText("TENANT_ADMIN");
  await expect(directory).toContainText("Administrador de organización");
  await expect(directory).toContainText("Inactivos");

  // WCAG 2.2 AA in light & dark + 320px/390px without horizontal overflow
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const theme of ["light", "dark"]) {
    await page.evaluate((t) => {
      document.documentElement.dataset.theme = t;
    }, theme);
    const axe = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(axe.violations).toEqual([]);
  }

  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 740 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > document.documentElement.clientWidth,
    );
    expect(overflow).toBe(false);
  }
  await page.setViewportSize({ width: 1280, height: 800 });

  // Open ManageUserModal for Sofía Gómez
  const sofiaRow = page.getByRole("listitem").filter({ hasText: "Sofía Gómez" });
  await sofiaRow.getByRole("button", { name: "Gestionar" }).click();
  const dialog = page.getByRole("dialog", { name: /Gestionar usuario · Sofía Gómez/i });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText("Registrar conformidad");

  // Separate assisted password reset works without closing or touching profile
  await dialog.getByRole("tab", { name: "Seguridad y acceso" }).click();
  await dialog.getByLabel("Nueva contraseña", { exact: true }).fill("ClaveTemporal#2027");
  await dialog.getByLabel("Confirmar nueva contraseña").fill("ClaveTemporal#2027");
  await dialog.getByRole("button", { name: "Restablecer contraseña" }).click();
  await expect(dialog.getByRole("status")).toContainText("Contraseña restablecida correctamente");
  expect(lastResetPayload).toEqual({ new_password: "ClaveTemporal#2027" });

  // Save role edit
  await dialog.getByRole("tab", { name: "Perfil y permisos" }).click();
  await dialog.getByLabel("Rol en la organización").selectOption("LEADER");
  await dialog.getByRole("button", { name: "Guardar cambios" }).click();
  expect(lastManagePayload?.role).toBe("LEADER");

  // Navigate to Audit Logs filtered by Sofía Gómez
  await sofiaRow.getByRole("button", { name: "Auditoría" }).click();
  await expect(page.getByRole("heading", { name: "Auditoría de seguridad" })).toBeVisible();
  expect(lastAuditQuery).toContain("user_id=200");
  await expect(page.getByRole("status")).toContainText("Usuario: Sofía Gómez");

  // Clearing filter removes user param from URL
  await page.getByRole("button", { name: "Quitar filtro de usuario" }).click();
  expect(new URL(page.url()).search).toBe("");
  expect(errors).toEqual([]);
});



