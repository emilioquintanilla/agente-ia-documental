import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath, URL } from "node:url";
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

async function withViteServer(fn) {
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
    await fn(server);
  } finally {
    await server.close();
  }
}

test("AssignmentWorkflow helpers validate rejection reason, conformity eligibility, and existing conformity detection", async () => {
  await withViteServer(async (server) => {
    const mod = await server.ssrLoadModule(
      "/src/features/document-access/ui/AssignmentWorkflow.tsx",
    );

    assert.equal(mod.validateRejectionReason("").valid, false);
    assert.equal(mod.validateRejectionReason("    ").valid, false);
    assert.equal(mod.validateRejectionReason("  abc ").valid, false);
    const ok = mod.validateRejectionReason("  Falta anexo vigente  ");
    assert.equal(ok.valid, true);
    assert.equal(ok.trimmed, "Falta anexo vigente");
    assert.equal(mod.validateRejectionReason("x".repeat(501)).valid, false);

    for (const status of ["PENDING", "VIEWED", "ACCEPTED", "APPROVED"]) {
      assert.equal(
        mod.canRegisterConformity({ status, signedAt: undefined }),
        true,
      );
    }
    assert.equal(
      mod.canRegisterConformity({ status: "APPROVED", signedAt: "2027-01-01" }),
      false,
    );
    assert.equal(
      mod.canRegisterConformity({ status: "SIGNED", signedAt: "2027-01-01" }),
      false,
    );
    assert.equal(
      mod.canRegisterConformity({ status: "REJECTED", signedAt: undefined }),
      false,
    );

    const list = [
      {
        assignmentId: "a1",
        documentId: "doc-1",
        assignedToUserId: "u-2",
        status: "SIGNED",
        signedAt: "2027-01-01T10:00:00Z",
      },
      {
        assignmentId: "a2",
        documentId: "doc-1",
        assignedToUserId: "u-3",
        status: "PENDING",
        signedAt: undefined,
      },
    ];
    assert.equal(
      mod.findExistingConformityAssignment(list, "doc-1", "u-2")?.assignmentId,
      "a1",
    );
    assert.equal(
      mod.findExistingConformityAssignment(list, "doc-1", "u-3"),
      null,
    );
    assert.equal(
      mod.findExistingConformityAssignment(undefined, "doc-1", "u-2"),
      null,
    );
  });
});

test("auditLabels formats conformity and reassignment metadata in ordered, human-readable form", async () => {
  await withViteServer(async (server) => {
    const mod = await server.ssrLoadModule(
      "/src/features/audit-logs/lib/auditLabels.ts",
    );

    assert.equal(
      mod.formatAuditActionLabel("DOCUMENT_ASSIGNMENT_SIGNED"),
      "Conformidad interna registrada",
    );
    assert.equal(
      mod.formatAuditResourceLabel("document_assignment"),
      "Asignación documental",
    );

    const entries = mod.formatAuditMetadataEntries({
      document_sha256: "b".repeat(64),
      conformity_mode: "INTERNAL_AUDITABLE",
      lifecycle_status: "ACTIVE",
      version_number: 2,
      had_conformity: true,
      previous_status: "SIGNED",
    });

    assert.deepEqual(
      entries.map((e) => e.key),
      [
        "version_number",
        "lifecycle_status",
        "conformity_mode",
        "document_sha256",
        "previous_status",
        "had_conformity",
      ],
    );
    assert.equal(entries[0].value, "v2");
    assert.equal(entries[1].value, "Vigente");
    assert.equal(entries[2].value, "Conformidad interna auditable");
    assert.equal(entries[4].value, "Conformidad registrada");
    assert.equal(entries[5].value, "Sí");

    assert.equal(
      mod.summarizeAuditMetadata({
        version_number: 2,
        conformity_mode: "INTERNAL_AUDITABLE",
      }),
      "v2 · Conformidad interna auditable",
    );
    assert.equal(
      mod.summarizeAuditMetadata({ had_conformity: true }),
      "Reasignación (tenía conformidad previa)",
    );
  });
});
