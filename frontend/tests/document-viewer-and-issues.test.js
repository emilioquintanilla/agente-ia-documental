import assert from "node:assert/strict";
import test from "node:test";
import {
  getDocumentContent,
  isOfficeBinaryDocument,
  listDocumentIssues,
  resolveInitialViewerTab,
} from "../src/features/document-access/api/document-access.api.ts";
import {
  reprocessDocument,
  updateDocumentMarkdown,
} from "../src/features/documents/api/document.api.ts";

test("Office binaries open directly on the Markdown tab while PDF and Markdown open on Original", () => {
  assert.equal(
    isOfficeBinaryDocument(
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "Manual_A.docx",
    ),
    true,
  );
  assert.equal(resolveInitialViewerTab("", "Tabla_B.xlsx"), "markdown");
  assert.equal(resolveInitialViewerTab("", "Resumen_C.pptx"), "markdown");
  assert.equal(
    resolveInitialViewerTab("application/pdf", "Guia_D.pdf"),
    "original",
  );
  assert.equal(
    resolveInitialViewerTab("text/markdown", "Politica_E.md"),
    "original",
  );
});

test("getDocumentContent normalizes persisted markdown, fallback indicator, profile, and permissions", async () => {
  const client = async (path, options) => {
    assert.equal(path, "/api/v1/documents/doc-synthetic-1/content");
    assert.equal(options.method, "GET");
    return {
      document_id: "doc-synthetic-1",
      filename: "Procedimiento_A.pdf",
      content: "# Procedimiento A\n\nContenido sintetico.",
      markdown: "# Procedimiento A\n\nContenido sintetico.",
      chunk_count: 6,
      mime_type: "application/pdf",
      status: "PROCESSED",
      markdown_is_fallback: true,
      markdown_edited_manually: false,
      markdown_updated_at: "2026-12-13T12:00:00Z",
      document_profile: {
        official_title: "Procedimiento Operativo A",
        document_type: "procedimiento",
        executive_summary: "Resumen sintetico del procedimiento.",
        key_attributes: {
          Vigencia: "2026",
          Alcance: "Organizacion completa",
        },
        main_sections: ["Objetivo", "Pasos"],
      },
      processing_error: null,
      can_manage: true,
      allow_download: true,
    };
  };

  const result = await getDocumentContent(client, "doc-synthetic-1");
  assert.equal(result.documentId, "doc-synthetic-1");
  assert.equal(result.markdownIsFallback, true);
  assert.equal(result.markdownEditedManually, false);
  assert.equal(result.canManage, true);
  assert.equal(result.allowDownload, true);
  assert.equal(result.chunkCount, 6);
  assert.equal(
    result.documentProfile?.officialTitle,
    "Procedimiento Operativo A",
  );
  assert.deepEqual(result.documentProfile?.keyAttributes, [
    { label: "Vigencia", value: "2026" },
    { label: "Alcance", value: "Organizacion completa" },
  ]);
  assert.deepEqual(result.documentProfile?.mainSections, ["Objetivo", "Pasos"]);
});

test("listDocumentIssues fetches /api/v1/documents/issues and normalizes failed records", async () => {
  const client = async (path, options) => {
    assert.equal(path, "/api/v1/documents/issues?limit=50&offset=0");
    assert.equal(options.method, "GET");
    return {
      items: [
        {
          document_id: "doc-failed-1",
          filename: "Anexo_Fallido.pdf",
          mime_type: "application/pdf",
          status: "FAILED",
          processing_error:
            "El documento superó el límite máximo de texto extraíble permitido.",
          created_at: "2026-12-13T10:00:00Z",
          updated_at: "2026-12-13T10:05:00Z",
          can_manage: true,
          can_delete: true,
        },
      ],
      offset: 0,
      has_more: false,
    };
  };

  const page = await listDocumentIssues(client);
  assert.equal(page.items.length, 1);
  assert.equal(page.items[0].documentId, "doc-failed-1");
  assert.equal(page.items[0].status, "FAILED");
  assert.equal(page.items[0].canManage, true);
  assert.equal(page.items[0].canDelete, true);
  assert.equal(page.hasMore, false);
});

test("updateDocumentMarkdown and reprocessDocument hit the expected embedding endpoints", async () => {
  const calls = [];
  const client = async (path, options) => {
    calls.push({ path, options });
    if (options.method === "PUT") {
      return {
        document_id: "doc-1",
        status: "PROCESSED",
        markdown_edited_manually: true,
        chunk_count: 4,
      };
    }
    return {
      document_id: "doc-1",
      status: "PROCESSED",
    };
  };

  const edited = await updateDocumentMarkdown(
    client,
    "doc-1",
    "# Texto Curado\n\nContenido revisado.",
  );
  assert.equal(calls[0].path, "/api/v1/documents/doc-1/markdown");
  assert.equal(calls[0].options.method, "PUT");
  assert.equal(
    calls[0].options.body,
    JSON.stringify({ markdown: "# Texto Curado\n\nContenido revisado." }),
  );
  assert.equal(edited.markdownEditedManually, true);
  assert.equal(edited.chunkCount, 4);

  const reprocessed = await reprocessDocument(client, "doc-1");
  assert.equal(calls[1].path, "/api/v1/documents/doc-1/reprocess");
  assert.equal(calls[1].options.method, "POST");
  assert.equal(reprocessed.status, "PROCESSED");
});
