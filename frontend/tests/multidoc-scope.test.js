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

test("Multi-doc scope: mergeSelectedDocuments accumulates documents instead of overwriting", async () => {
  await withViteServer(async (server) => {
    const mod = await server.ssrLoadModule(
      "/src/features/conversations/hooks/useConversations.ts",
    );

    const first = {
      documentId: "doc-1",
      filename: "Finanzas-y-Dirección-Financiera.md",
      status: "PROCESSED",
    };
    const second = {
      documentId: "doc-2",
      filename: "Presupuesto-2026.pdf",
      status: "PROCESSED",
    };

    const merged = mod.mergeSelectedDocuments([first], [second]);
    assert.equal(merged.limitExceeded, false);
    assert.deepEqual(
      merged.documents.map((d) => [d.documentId, d.filename]),
      [
        ["doc-1", "Finanzas-y-Dirección-Financiera.md"],
        ["doc-2", "Presupuesto-2026.pdf"],
      ],
    );

    // Re-adding an existing document deduplicates and keeps its real filename over placeholder text.
    const deduped = mod.mergeSelectedDocuments(merged.documents, [
      {
        documentId: "doc-1",
        filename: "Documento seleccionado",
        status: "PROCESSED",
      },
    ]);
    assert.equal(deduped.documents.length, 2);
    assert.equal(
      deduped.documents[0].filename,
      "Finanzas-y-Dirección-Financiera.md",
    );
  });
});

test("Multi-doc scope: mergeSelectedDocuments enforces the 12-document cap cleanly", async () => {
  await withViteServer(async (server) => {
    const mod = await server.ssrLoadModule(
      "/src/features/conversations/hooks/useConversations.ts",
    );
    const existing = Array.from({ length: 12 }, (_, idx) => ({
      documentId: `doc-${idx + 1}`,
      filename: `archivo-${idx + 1}.pdf`,
      status: "PROCESSED",
    }));

    const overflow = mod.mergeSelectedDocuments(existing, [
      {
        documentId: "doc-13",
        filename: "extra.pdf",
        status: "PROCESSED",
      },
    ]);
    assert.equal(overflow.limitExceeded, true);
    assert.equal(overflow.documents.length, 12);
  });
});

test("Multi-doc scope: applyResolvedDocumentMetadata restores real filenames after reload hydration", async () => {
  await withViteServer(async (server) => {
    const mod = await server.ssrLoadModule(
      "/src/features/conversations/hooks/useConversations.ts",
    );
    const apiMod = await server.ssrLoadModule(
      "/src/features/conversations/api/conversations.api.ts",
    );

    assert.equal(
      mod.hasRealDocumentFilename(apiMod.PLACEHOLDER_DOCUMENT_FILENAME),
      false,
    );
    assert.equal(mod.hasRealDocumentFilename("Manual-Operativo.pdf"), true);

    const hydratedConversations = [
      {
        id: "conv-1",
        title: "Comparativa",
        updatedAt: Date.now(),
        messages: [],
        selectedDocuments: [
          {
            documentId: "doc-1",
            filename: apiMod.PLACEHOLDER_DOCUMENT_FILENAME,
            status: "PROCESSED",
          },
          {
            documentId: "doc-2",
            filename: apiMod.PLACEHOLDER_DOCUMENT_FILENAME,
            status: "PROCESSED",
          },
        ],
      },
    ];

    const resolvedMap = new Map([
      [
        "doc-1",
        {
          documentId: "doc-1",
          filename: "Finanzas-y-Dirección-Financiera.md",
          status: "PROCESSED",
        },
      ],
      [
        "doc-2",
        {
          documentId: "doc-2",
          filename: "Politica-Tesoreria.pdf",
          status: "PROCESSED",
        },
      ],
    ]);

    const updated = mod.applyResolvedDocumentMetadata(
      hydratedConversations,
      resolvedMap,
    );
    assert.deepEqual(
      updated[0].selectedDocuments.map((d) => d.filename),
      ["Finanzas-y-Dirección-Financiera.md", "Politica-Tesoreria.pdf"],
    );
  });
});
