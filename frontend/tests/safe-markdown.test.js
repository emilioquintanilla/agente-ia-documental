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

test("SafeMarkdown normalizes citation variants, preserves consecutive ordered lists with sub-bullets, and renders <br> and ---", async () => {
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
      "Resumen con citas variadas [Fuente 1, 2], rango [Fuente 1-3] y corchetes anchos 【Fuente 2】.",
      "",
      "---",
      "",
      "1. **Bloque 1** [Fuente 1]",
      "   - Subtema A",
      "   - Subtema B",
      "",
      "2. **Bloque 2**",
      "[Fuente 2]",
      "   - Subtema C",
      "",
      "3. **Bloque 3** [Fuente 3]",
      "",
      "| Aspecto | Programa A | Programa B |",
      "| --- | --- | --- |",
      "| Modalidad | Online<br>En directo | Presencial<br/>Mixta |",
    ].join("\n");

    const html = renderToStaticMarkup(
      React.createElement(SafeMarkdown, {
        content: md,
        sourceCount: 3,
        sources: [
          {
            documentId: "d1",
            chunkId: "c1",
            content: "A",
            score: 0.9,
            filename: "Finanzas.md",
            section: "Módulo 5",
          },
          {
            documentId: "d2",
            chunkId: "c2",
            content: "B",
            score: 0.85,
            filename: "IA.md",
            section: "Datos Clave",
          },
          {
            documentId: "d3",
            chunkId: "c3",
            content: "C",
            score: 0.8,
            filename: "Finanzas.md",
            section: "Módulo 6",
          },
        ],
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
    assert.match(html, /Online<br\/>En directo/);
    assert.match(html, /Presencial<br\/>Mixta/);
    assert.doesNotMatch(html, /&lt;br/i);

    // All citation variants rendered as compact micro-badges 1, 2, 3 with WCAG-compatible aria-labels
    assert.match(html, /aria-label="Fuente 1 · Finanzas\.md · Módulo 5">1<\/button>/);
    assert.match(html, /aria-label="Fuente 2 · IA\.md · Datos Clave">2<\/button>/);
    assert.match(html, /aria-label="Fuente 3 · Finanzas\.md · Módulo 6">3<\/button>/);
    assert.doesNotMatch(html, /【Fuente/);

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
