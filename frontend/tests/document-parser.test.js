import assert from "node:assert/strict";
import test from "node:test";
import {
  isConvertibleOfficeOrPdfFile,
  isSupportedDocumentFile,
  SUPPORTED_DOCUMENT_ACCEPT,
} from "../src/features/documents/lib/supported-formats.ts";
import {
  getDocumentParserSettings,
  patchDocumentParserSettings,
} from "../src/features/settings-ai/api/settings-ai.api.ts";

test("SUPPORTED_DOCUMENT_ACCEPT includes PDF, Office, Markdown, and TXT extensions", () => {
  for (const ext of [".pdf", ".docx", ".xlsx", ".pptx", ".md", ".txt"]) {
    assert.ok(SUPPORTED_DOCUMENT_ACCEPT.includes(ext), `Missing ${ext}`);
  }
  assert.equal(isSupportedDocumentFile({ name: "manual_operativo.pdf" }), true);
  assert.equal(isSupportedDocumentFile({ name: "procedimiento.docx" }), true);
  assert.equal(isSupportedDocumentFile({ name: "tabla_datos.xlsx" }), true);
  assert.equal(isSupportedDocumentFile({ name: "resumen.pptx" }), true);
  assert.equal(isSupportedDocumentFile({ name: "guia.md" }), true);
  assert.equal(isSupportedDocumentFile({ name: "notas.txt" }), true);
  assert.equal(isSupportedDocumentFile({ name: "ejecutable.exe" }), false);
  assert.equal(isConvertibleOfficeOrPdfFile({ name: "manual.pdf" }), true);
  assert.equal(isConvertibleOfficeOrPdfFile({ name: "datos.xlsx" }), true);
  assert.equal(isConvertibleOfficeOrPdfFile({ name: "guia.md" }), false);
});

test("getDocumentParserSettings and patchDocumentParserSettings normalize options and hit /api/integrations/document-parser/", async () => {
  const calls = [];
  const authClient = async (path, options) => {
    calls.push({ path, options });
    if (options.method === "GET") {
      return {
        provider: "document_parser",
        engine: "mineru",
        tier: "flash",
        configured_tier: "flash",
        default_tier: "flash",
        max_tier: "basic",
        office_tier: "flash",
        options: null,
        updated_at: null,
      };
    }
    return {
      provider: "document_parser",
      engine: "mineru",
      tier: "basic",
      configured_tier: "basic",
      default_tier: "flash",
      max_tier: "basic",
      office_tier: "flash",
      options: [
        {
          id: "flash",
          label: "Rápido (flash)",
          description: "Rápido",
          available: true,
          locked_reason: null,
        },
        {
          id: "basic",
          label: "Equilibrado con OCR y tablas (basic)",
          description: "ONNX local",
          available: true,
          locked_reason: null,
        },
        {
          id: "standard",
          label: "Máxima precisión (standard)",
          description: "Institucional",
          available: false,
          locked_reason: "Requiere DOCUMENT_PARSER_MAX_TIER=standard",
        },
      ],
      updated_at: "2026-12-13T05:00:00+00:00",
    };
  };

  const controller = new AbortController();
  const initial = await getDocumentParserSettings(authClient, {
    signal: controller.signal,
  });
  assert.equal(initial.tier, "flash");
  assert.deepEqual(initial.options, []);
  assert.equal(calls[0].path, "/api/integrations/document-parser/");
  assert.equal(calls[0].options.method, "GET");
  assert.equal(calls[0].options.signal, controller.signal);

  const updated = await patchDocumentParserSettings(authClient, "basic");
  assert.equal(updated.tier, "basic");
  assert.equal(updated.options.length, 3);
  assert.equal(updated.options[2].available, false);
  assert.equal(calls[1].path, "/api/integrations/document-parser/");
  assert.equal(calls[1].options.method, "PATCH");
  assert.equal(calls[1].options.body, JSON.stringify({ tier: "basic" }));
});
