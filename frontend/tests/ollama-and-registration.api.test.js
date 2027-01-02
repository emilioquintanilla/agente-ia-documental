import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";

test("registration, google OIDC, ollama and studio API adapters target expected endpoints", async () => {
  const origWindow = globalThis.window;
  globalThis.window = { location: { hostname: "localhost" } };
  const server = await createServer({
    configFile: false,
    resolve: { alias: { "@": new URL("../src", import.meta.url).pathname } },
    server: { middlewareMode: true, hmr: false },
    appType: "custom",
  });
  try {
    const authApi = await server.ssrLoadModule(
      "/src/features/auth/api/auth.api.ts",
    );
    const aiApi = await server.ssrLoadModule(
      "/src/features/settings-ai/api/settings-ai.api.ts",
    );
    const studioApi = await server.ssrLoadModule(
      "/src/features/studio/api/studio.api.ts",
    );

    const calls = [];
    const fakeClient = async (path, options = {}) => {
      calls.push({ path, method: options.method || "GET" });
      return {
        active_provider: "ollama",
        available_providers: ["groq", "ollama"],
        items: [],
      };
    };

    await aiApi.getActiveAIProvider(fakeClient);
    await aiApi.setActiveAIProvider(fakeClient, "ollama");
    await aiApi.getOllamaSettings(fakeClient);
    await aiApi.listOllamaModels(fakeClient);
    await aiApi.pullOllamaModel(fakeClient, "qwen2.5:3b");
    await aiApi.getOllamaPullStatus(fakeClient);
    await aiApi.testOllamaConnection(fakeClient, "qwen2.5:3b");
    await studioApi.listStudioArtifacts(fakeClient);
    await studioApi.listStudioJobs(fakeClient);

    assert.deepEqual(
      calls.map((c) => `${c.method} ${c.path}`),
      [
        "GET /api/integrations/ai/provider/",
        "PATCH /api/integrations/ai/provider/",
        "GET /api/integrations/ollama/",
        "GET /api/integrations/ollama/models/",
        "POST /api/integrations/ollama/pull/",
        "GET /api/integrations/ollama/pull/status/",
        "POST /api/integrations/ollama/test/",
        "GET /api/v1/studio/artifacts",
        "GET /api/v1/studio/jobs",
      ],
    );

    assert.equal(typeof authApi.setupStatusRequest, "function");
    assert.equal(typeof authApi.registerRequest, "function");
    assert.equal(typeof authApi.passwordResetRequest, "function");
    assert.equal(typeof authApi.requestPasswordReset, "function");
    assert.equal(typeof authApi.confirmPasswordReset, "function");
    assert.equal(typeof authApi.googleOidcLoginRequest, "function");

    const origFetch = globalThis.fetch;
    const fetched = [];
    globalThis.fetch = async (url, init = {}) => {
      fetched.push({
        url: String(url),
        method: init.method || "GET",
        body: init.body ? JSON.parse(String(init.body)) : null,
      });
      return new Response(
        JSON.stringify({ status: "accepted", detail: "ok" }),
        {
          status: 200,
          headers: { "Content-Type": "application/json" },
        },
      );
    };
    try {
      await authApi.requestPasswordReset("usuario@example.com");
      await authApi.confirmPasswordReset(
        "uid-123",
        "tok-456",
        "ClaveSegura!2027",
      );
    } finally {
      globalThis.fetch = origFetch;
    }

    assert.equal(fetched.length, 2);
    assert.ok(fetched[0].url.endsWith("/api/users/password-reset/request/"));
    assert.equal(fetched[0].method, "POST");
    assert.deepEqual(fetched[0].body, { email: "usuario@example.com" });
    assert.ok(fetched[1].url.endsWith("/api/users/password-reset/confirm/"));
    assert.equal(fetched[1].method, "POST");
    assert.deepEqual(fetched[1].body, {
      uid: "uid-123",
      token: "tok-456",
      new_password: "ClaveSegura!2027",
    });
  } finally {
    await server.close();
    if (origWindow === undefined) {
      delete globalThis.window;
    } else {
      globalThis.window = origWindow;
    }
  }
});

