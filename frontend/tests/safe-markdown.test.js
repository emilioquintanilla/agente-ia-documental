import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath, URL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

test("SafeMarkdown renders headings, lists, bold, code, clickable citations, and escapes XSS HTML", async () => {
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
    const { SafeMarkdown } = await server.ssrLoadModule(
      "/src/features/chat/ui/SafeMarkdown.tsx",
    );
    const malicious = [
      "# Resumen",
      "",
      "El plazo es **45 dias** segun [Fuente 1] y codigo `ACTA-2026-014`.",
      "",
      "- Punto uno con <script>alert('xss')</script>",
      '- Punto dos con <svg onload="alert(1)"><foreignObject></foreignObject></svg>',
    ].join("\n");

    const html = renderToStaticMarkup(
      React.createElement(SafeMarkdown, {
        content: malicious,
        sourceCount: 2,
        sources: [
          {
            documentId: "d1",
            chunkId: "c1",
            content: "Extracto 1",
            score: 0.9,
            filename: "manual.pdf",
            section: "Plazos",
          },
        ],
        onCitationClick: () => {},
      }),
    );

    assert.match(html, /<h3[^>]*>Resumen<\/h3>/);
    assert.match(html, /<strong>45 dias<\/strong>/);
    assert.match(html, /<code>ACTA-2026-014<\/code>/);
    assert.match(
      html,
      /<button[^>]*class="citation-chip"[^>]*title="Fuente 1 · manual\.pdf · Plazos"[^>]*aria-label="Fuente 1 · manual\.pdf · Plazos"[^>]*>1<\/button>/,
    );
    assert.doesNotMatch(html, /<script>/i);
    assert.doesNotMatch(html, /<svg/i);
    assert.match(html, /&lt;script&gt;/);
  } finally {
    await server.close();
  }
});

test("SafeMarkdown normalizes dagger and range citation variants (including inside bold/italic), preserves consecutive ordered lists, and renders <br> and ---", async () => {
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
    const { SafeMarkdown } = await server.ssrLoadModule(
      "/src/features/chat/ui/SafeMarkdown.tsx",
    );
    const md = [
      "Resumen con citas variadas [Fuente 1, 2], daga 【1†Fuente 1】 / [2†Fuente 2], rango [Fuente 3-6] y negrita **conclusión [Fuente 3-6] y 【1†Fuente 1】**.",
      "",
      "---",
      "",
      "1. **Bloque 1** [Fuente 1]",
      "   - Subtema A",
      "   - Subtema B",
      "",
      "2. **Bloque 2**",
      "【2†Fuente 2】",
      "   - Subtema C",
      "",
      "3. **Bloque 3** [Fuente 3-6]",
      "",
      "| Aspecto | Opción A | Opción B |",
      "| --- | --- | --- |",
      "| Régimen | Remoto<br>Continuo | Mixto<br/>Turnos |",
    ].join("\n");

    const sources = [1, 2, 3, 4, 5, 6].map((n) => ({
      documentId: `d${n}`,
      chunkId: `c${n}`,
      content: `Extracto ${n}`,
      score: 0.9 - n * 0.02,
      filename: n % 2 === 1 ? "Documento_A.md" : "Manual_B.md",
      section: `Sección ${n}`,
    }));

    const html = renderToStaticMarkup(
      React.createElement(SafeMarkdown, {
        content: md,
        sourceCount: 6,
        sources,
        onCitationClick: () => {},
      }),
    );

    // Single continuous <ol> (never reset to 1., 1., 1.) with nested <ul class="md-sublist">
    const olMatches = html.match(/<ol\b/g) || [];
    assert.equal(olMatches.length, 1);
    assert.match(html, /class="md-sublist"/);
    assert.match(html, /Bloque 1/);
    assert.match(html, /Bloque 2/);
    assert.match(html, /Bloque 3/);

    // Horizontal rule rendered as <hr>, not literal "---"
    assert.match(html, /<hr class="md-divider"\/>/);
    assert.doesNotMatch(html, /<p[^>]*>---<\/p>/);

    // Safe React <br/> inside table cells (no literal "&lt;br&gt;")
    assert.match(html, /Remoto<br\/>Continuo/);
    assert.match(html, /Mixto<br\/>Turnos/);
    assert.doesNotMatch(html, /&lt;br/i);

    // Dagger citations (【1†Fuente 1】, [2†Fuente 2]) and ranges ([Fuente 3-6], even inside **bold**) expand cleanly to clickable micro-badges 1..6 with zero raw text left behind
    for (let n = 1; n <= 6; n += 1) {
      const expectedFile = n % 2 === 1 ? "Documento_A\\.md" : "Manual_B\\.md";
      assert.match(
        html,
        new RegExp(
          `aria-label="Fuente ${n} · ${expectedFile} · Sección ${n}">${n}</button>`,
        ),
      );
    }
    assert.doesNotMatch(html, /†/);
    assert.doesNotMatch(html, /【/);
    assert.doesNotMatch(html, /\[Fuente/i);
    assert.doesNotMatch(html, /3-6/);

    // Indented sub-bullets inside unordered lists also nest cleanly as <ul class="md-sublist">
    const nestedUnorderedHtml = renderToStaticMarkup(
      React.createElement(SafeMarkdown, {
        content: [
          "- **Bloque principal**",
          "  - Subtema 1",
          "  - Subtema 2",
        ].join("\n"),
      }),
    );
    assert.match(nestedUnorderedHtml, /class="md-list md-list--unordered"/);
    assert.match(nestedUnorderedHtml, /class="md-sublist"/);
    assert.match(nestedUnorderedHtml, /Subtema 1/);
    assert.match(nestedUnorderedHtml, /Subtema 2/);
  } finally {
    await server.close();
  }
});

test("SafeMarkdown renders > callout blocks with inline formatting, citations, and XSS escaping", async () => {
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
    const { SafeMarkdown } = await server.ssrLoadModule(
      "/src/features/chat/ui/SafeMarkdown.tsx",
    );
    const md = [
      "> **Control interno:** Verificar vigencia [Fuente 1].",
      "> Sin HTML inseguro <img src=x onerror=alert(1)>.",
    ].join("\n");

    const html = renderToStaticMarkup(
      React.createElement(SafeMarkdown, {
        content: md,
        sourceCount: 1,
        sources: [
          {
            documentId: "d1",
            chunkId: "c1",
            content: "Extracto 1",
            score: 0.92,
            filename: "manual.pdf",
            section: "Control",
          },
        ],
        onCitationClick: () => {},
      }),
    );

    assert.match(html, /<blockquote class="md-callout">/);
    assert.match(html, /<strong>Control interno:<\/strong>/);
    assert.match(html, /class="citation-chip"/);
    assert.doesNotMatch(html, /<img\b/i);
    assert.match(html, /&lt;img /);
  } finally {
    await server.close();
  }
});
