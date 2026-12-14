import assert from "node:assert/strict";
import test from "node:test";
import {
  formatLifecycleLabel,
  formatVersionBadge,
  isNonActiveLifecycle,
  lifecycleBadgeClass,
} from "../src/entities/document/lib/lifecycle.ts";
import {
  getDocumentContent,
  listDocumentVersions,
} from "../src/features/document-access/api/document-access.api.ts";
import { searchDocuments } from "../src/features/document-search/api/document-search.api.ts";
import {
  updateDocumentLifecycle,
  uploadDocumentVersion,
} from "../src/features/documents/api/document.api.ts";

test("lifecycle helpers format Spanish labels, badges, and non-active flags", () => {
  assert.equal(formatLifecycleLabel("ACTIVE"), "Vigente");
  assert.equal(formatLifecycleLabel("DRAFT"), "Borrador");
  assert.equal(formatLifecycleLabel("SUPERSEDED"), "Obsoleto");
  assert.equal(formatVersionBadge(2, "ACTIVE"), "v2 · Vigente");
  assert.equal(formatVersionBadge(1, "SUPERSEDED"), "v1 · Obsoleto");
  assert.equal(isNonActiveLifecycle("ACTIVE"), false);
  assert.equal(isNonActiveLifecycle("DRAFT"), true);
  assert.equal(isNonActiveLifecycle("SUPERSEDED"), true);
  assert.equal(
    lifecycleBadgeClass("DRAFT"),
    "lifecycle-badge lifecycle-draft",
  );
});

test("searchDocuments sends lifecycle_status when filtered and omits it for ALL", async () => {
  const seen = [];
  const client = async (path) => {
    seen.push(path);
    return {
      items: [
        {
          document_id: "doc-v2",
          filename: "Documento_A.md",
          mime_type: "text/markdown",
          status: "PROCESSED",
          chunk_count: 4,
          lifecycle_status: "ACTIVE",
          version_group_id: "doc-v1",
          version_number: 2,
          supersedes_document_id: "doc-v1",
          version_note: "Revision anual",
        },
      ],
      total: 1,
      limit: 20,
      offset: 0,
    };
  };

  const activeResult = await searchDocuments(client, {
    status: "PROCESSED",
    lifecycleStatus: "ACTIVE",
  });
  assert.ok(seen[0].includes("lifecycle_status=ACTIVE"));
  assert.equal(activeResult.items[0].lifecycleStatus, "ACTIVE");
  assert.equal(activeResult.items[0].versionNumber, 2);
  assert.equal(activeResult.items[0].versionGroupId, "doc-v1");
  assert.equal(activeResult.items[0].versionNote, "Revision anual");

  await searchDocuments(client, {
    status: "PROCESSED",
    lifecycleStatus: "ALL",
  });
  assert.equal(seen[1].includes("lifecycle_status="), false);
});

test("listDocumentVersions and getDocumentContent normalize version timeline metadata", async () => {
  const client = async (path, options) => {
    assert.equal(options.method, "GET");
    if (path.endsWith("/versions")) {
      return {
        version_group_id: "doc-v1",
        items: [
          {
            document_id: "doc-v2",
            filename: "Manual_B_v2.md",
            mime_type: "text/markdown",
            status: "PROCESSED",
            lifecycle_status: "ACTIVE",
            version_group_id: "doc-v1",
            version_number: 2,
            supersedes_document_id: "doc-v1",
            version_note: "Actualizacion operativa",
            created_at: "2026-12-13T12:00:00Z",
            updated_at: "2026-12-13T12:00:00Z",
            is_current: true,
          },
          {
            document_id: "doc-v1",
            filename: "Manual_B_v1.md",
            mime_type: "text/markdown",
            status: "PROCESSED",
            lifecycle_status: "SUPERSEDED",
            version_group_id: "doc-v1",
            version_number: 1,
            supersedes_document_id: null,
            version_note: null,
            created_at: "2026-11-01T12:00:00Z",
            updated_at: "2026-12-13T12:00:00Z",
            is_current: false,
          },
        ],
      };
    }
    return {
      document_id: "doc-v2",
      filename: "Manual_B_v2.md",
      content: "# Manual B v2",
      markdown: "# Manual B v2",
      chunk_count: 5,
      mime_type: "text/markdown",
      status: "PROCESSED",
      lifecycle_status: "ACTIVE",
      version_group_id: "doc-v1",
      version_number: 2,
      supersedes_document_id: "doc-v1",
      version_note: "Actualizacion operativa",
      can_manage: true,
      allow_download: true,
    };
  };

  const timeline = await listDocumentVersions(client, "doc-v2");
  assert.equal(timeline.versionGroupId, "doc-v1");
  assert.equal(timeline.items.length, 2);
  assert.equal(timeline.items[0].versionNumber, 2);
  assert.equal(timeline.items[0].isCurrent, true);
  assert.equal(timeline.items[1].lifecycleStatus, "SUPERSEDED");

  const content = await getDocumentContent(client, "doc-v2");
  assert.equal(content.versionNumber, 2);
  assert.equal(content.lifecycleStatus, "ACTIVE");
  assert.equal(content.versionNote, "Actualizacion operativa");
});

test("updateDocumentLifecycle and uploadDocumentVersion hit the expected lifecycle endpoints", async () => {
  const calls = [];
  const client = async (path, options) => {
    calls.push({ path, options });
    if (options.method === "PATCH") {
      return {
        document_id: "doc-v2",
        lifecycle_status: "ACTIVE",
        version_group_id: "doc-v1",
        version_number: 2,
        version_note: "Aprobado",
        demoted_document_ids: ["doc-v1"],
      };
    }
    return {
      document_id: "doc-v3",
      filename: "Procedimiento_C_v3.md",
      status: "PROCESSED",
      mime_type: "text/markdown",
      lifecycle_status: "DRAFT",
      version_group_id: "doc-v1",
      version_number: 3,
      supersedes_document_id: "doc-v2",
      version_note: "Borrador de revision",
    };
  };

  const updated = await updateDocumentLifecycle(client, "doc-v2", {
    lifecycleStatus: "ACTIVE",
    versionNote: "Aprobado",
  });
  assert.equal(calls[0].path, "/api/v1/documents/doc-v2/lifecycle");
  assert.equal(calls[0].options.method, "PATCH");
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    lifecycle_status: "ACTIVE",
    version_note: "Aprobado",
  });
  assert.deepEqual(updated.demotedDocumentIds, ["doc-v1"]);

  const fakeFile = new File(["# Contenido sintetico v3"], "Procedimiento_C_v3.md", {
    type: "text/markdown",
  });
  const created = await uploadDocumentVersion(client, "doc-v2", {
    file: fakeFile,
    targetLifecycle: "DRAFT",
    versionNote: "Borrador de revision",
  });
  assert.equal(calls[1].path, "/api/v1/documents/doc-v2/versions");
  assert.equal(calls[1].options.method, "POST");
  assert.equal(calls[1].options.body.get("target_lifecycle"), "DRAFT");
  assert.equal(calls[1].options.body.get("version_note"), "Borrador de revision");
  assert.equal(created.versionNumber, 3);
  assert.equal(created.lifecycleStatus, "DRAFT");
});
