import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath, URL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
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

test("Fase 1.1: QUICK_PROMPTS exposes 6 editable task cards compatible with starter chat flow", async () => {
  await withViteServer(async (server) => {
    const mod = await server.ssrLoadModule(
      "/src/features/chat/config/quickPrompts.ts",
    );
    const items = mod.QUICK_PROMPTS;
    assert.ok(Array.isArray(items));
    assert.ok(items.length >= 4 && items.length <= 6);
    assert.equal(items.length, 6);

    const summary = items.find((item) => item.id === "summary");
    assert.ok(summary);
    assert.equal(summary.title, "Resumir un documento");
    assert.equal(
      summary.prompt,
      "Resume los puntos principales de mis documentos.",
    );

    const ids = new Set(items.map((item) => item.id));
    assert.equal(ids.size, items.length);
    for (const item of items) {
      assert.ok(item.title.trim().length > 0);
      assert.ok(item.description.trim().length > 0);
      assert.ok(item.prompt.trim().length > 0);
    }
  });
});

test("Fase 1.3: normalizeSource preserves full excerpt and optional metadata, normalizing empty values to null", async () => {
  await withViteServer(async (server) => {
    const mod = await server.ssrLoadModule("/src/features/chat/api/chat.api.ts");
    const pdfSource = mod.normalizeSource({
      document_id: "doc-pdf",
      chunk_id: "chk-1",
      filename: "manual_operativo.pdf",
      content: "Extracto completo del procedimiento vigente.",
      score: 0.87,
      page: 12,
      section: "Sección 3.2",
      chunk_index: 4,
      rrf_score: 0.032,
    });
    assert.equal(pdfSource.filename, "manual_operativo.pdf");
    assert.equal(
      pdfSource.content,
      "Extracto completo del procedimiento vigente.",
    );
    assert.equal(pdfSource.page, 12);
    assert.equal(pdfSource.section, "Sección 3.2");
    assert.equal(pdfSource.chunkIndex, 4);
    assert.equal(pdfSource.rrfScore, 0.032);

    const txtSource = mod.normalizeSource({
      document_id: "doc-txt",
      chunk_id: "chk-2",
      filename: "politica.txt",
      content: "Texto plano sin paginación.",
      score: 0.74,
      page: null,
      section: "   ",
      chunk_index: null,
    });
    assert.equal(txtSource.page, null);
    assert.equal(txtSource.section, null);
    assert.equal(txtSource.chunkIndex, null);
  });
});

test("Fase 1.3: SourceList and SourceExcerptModal show exact excerpt and hide empty/null optional metadata", async () => {
  await withViteServer(async (server) => {
    const listMod = await server.ssrLoadModule(
      "/src/features/chat/ui/SourceList.tsx",
    );
    const modalMod = await server.ssrLoadModule(
      "/src/features/chat/ui/SourceExcerptModal.tsx",
    );

    const sources = [
      {
        documentId: "doc-1",
        chunkId: "chk-1",
        filename: "manual_compras.pdf",
        content: "Artículo 14: Toda compra superior a 500 USD requiere visto bueno de supervisión.",
        score: 0.86,
        page: 7,
        section: "Aprobaciones",
        chunkIndex: 2,
      },
      {
        documentId: "doc-2",
        chunkId: "chk-2",
        filename: "notas_internas.docx",
        content: "Lineamiento general para documentos sin número de página.",
        score: 0.71,
        page: null,
        section: "",
        chunkIndex: null,
      },
    ];

    const listHtml = renderToStaticMarkup(
      React.createElement(listMod.SourceList, {
        sources,
        activeSourceIndex: 0,
      }),
    );
    assert.ok(listHtml.includes("manual_compras.pdf"));
    assert.ok(listHtml.includes("Pág. 7"));
    assert.ok(listHtml.includes("Aprobaciones"));
    assert.ok(
      listHtml.includes(
        'class="source-badge-meta source-badge-meta--section" title="Aprobaciones"',
      ),
    );
    assert.ok(listHtml.includes("86 %"));
    assert.ok(listHtml.includes("notas_internas.docx"));
    assert.ok(!listHtml.includes("Pág. null"));

    const pdfModalHtml = renderToStaticMarkup(
      React.createElement(modalMod.SourceExcerptModal, {
        sources,
        activeIndex: 0,
        onClose: () => {},
        onSelectIndex: () => {},
      }),
    );
    assert.ok(pdfModalHtml.includes('role="dialog"'));
    assert.ok(pdfModalHtml.includes("Artículo 14: Toda compra superior a 500 USD"));
    assert.ok(pdfModalHtml.includes("Pág. 7"));
    assert.ok(pdfModalHtml.includes("Aprobaciones"));
    assert.ok(pdfModalHtml.includes("Fragmento #3"));
    assert.ok(pdfModalHtml.includes("Siguiente"));

    const docxModalHtml = renderToStaticMarkup(
      React.createElement(modalMod.SourceExcerptModal, {
        sources,
        activeIndex: 1,
        onClose: () => {},
        onSelectIndex: () => {},
      }),
    );
    assert.ok(docxModalHtml.includes("notas_internas.docx"));
    assert.ok(
      docxModalHtml.includes(
        "Lineamiento general para documentos sin número de página.",
      ),
    );
    assert.ok(!docxModalHtml.includes("Pág."));
    assert.ok(!docxModalHtml.includes("Fragmento #"));
    assert.ok(docxModalHtml.includes("Relevancia 71 %"));
  });
});
