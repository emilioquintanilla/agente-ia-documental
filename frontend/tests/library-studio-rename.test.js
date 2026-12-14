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

test("PR #24: document-title helpers preserve original extension and reject invalid or swapped extensions", async () => {
  await withViteServer(async (server) => {
    const mod = await server.ssrLoadModule(
      "/src/features/documents/lib/document-title.ts",
    );

    assert.deepEqual(mod.splitFilenameTitle("Documento_A.pdf"), {
      baseName: "Documento_A",
      extension: ".pdf",
    });
    assert.deepEqual(mod.splitFilenameTitle("Manual_Sin_Extension"), {
      baseName: "Manual_Sin_Extension",
      extension: "",
    });

    assert.deepEqual(
      mod.validateDocumentTitleInput("  Manual_B Revisado  ", "Documento_A.pdf"),
      { ok: true, normalized: "Manual_B Revisado.pdf" },
    );
    assert.deepEqual(
      mod.validateDocumentTitleInput("Manual_B.PDF", "Documento_A.pdf"),
      { ok: true, normalized: "Manual_B.pdf" },
    );
    assert.deepEqual(
      mod.validateDocumentTitleInput("Procedimiento v2.1", "Proc_C.docx"),
      { ok: true, normalized: "Procedimiento v2.1.docx" },
    );

    for (const invalid of [
      "",
      "   ",
      "../ruta",
      "carpeta/archivo",
      "carpeta\\archivo",
      "Manual_B.docx",
      "script.exe",
      "texto\u0000malo",
      "A".repeat(190),
    ]) {
      const result = mod.validateDocumentTitleInput(invalid, "Documento_A.pdf");
      assert.equal(result.ok, false, `Expected invalid title: ${invalid}`);
    }
  });
});

test("PR #24: renameDocumentTitle calls PATCH /api/v1/documents/{id}/title with trimmed payload", async () => {
  await withViteServer(async (server) => {
    const mod = await server.ssrLoadModule(
      "/src/features/documents/api/document.api.ts",
    );

    const calls = [];
    const fakeClient = async (path, options) => {
      calls.push({ path, options });
      return {
        document_id: "doc-1",
        filename: "Manual_B.pdf",
        previous_filename: "Documento_A.pdf",
        changed: true,
      };
    };

    const result = await mod.renameDocumentTitle(
      fakeClient,
      "doc-1",
      "Manual_B",
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].path, "/api/v1/documents/doc-1/title");
    assert.equal(calls[0].options.method, "PATCH");
    assert.deepEqual(JSON.parse(calls[0].options.body), { title: "Manual_B" });
    assert.deepEqual(result, {
      documentId: "doc-1",
      filename: "Manual_B.pdf",
      previousFilename: "Documento_A.pdf",
      changed: true,
    });
  });
});
