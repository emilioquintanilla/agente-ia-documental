-- Blandskron Documental database bootstrap.
-- Keep this file as the only orchestration point for schema setup.

BEGIN;

\ir extensions/001_extensions.sql
\ir schemas/003_tenants.sql
\ir schemas/001_documents.sql
\ir schemas/002_conversations.sql
\ir schemas/008_profiles.sql
\ir profile/audit_profiles.sql
\ir profile/versions.sql
\ir profile/avatars.sql
\ir schemas/009_exports.sql
\ir export/pdf_storage.sql
\ir schemas/010_google_drive_imports.sql
\ir drive/oauth_lifecycle.sql
\ir drive/import_lifecycle.sql
\ir schemas/011_notifications_audit.sql
\ir schemas/012_document_deletions.sql
\ir schemas/013_knowledge_studio.sql
\ir schemas/014_agent_orchestrator.sql
\ir schemas/015_document_versioning_and_tags.sql
\ir constraints/001_document_constraints.sql
\ir migrations/002_library_integrity.sql
\ir migrations/011_document_lifecycle_and_versioning.sql
\ir migrations/012_tenant_areas_groups_is_active.sql
\ir indexes/001_indexes.sql
\ir functions/001_functions.sql
\ir triggers/001_updated_at_triggers.sql
\ir seeds/001_reference_data.sql
\ir constraints/002_tenant_assignments.sql
\ir constraints/003_tenant_area_relations.sql
\ir constraints/004_tenant_hierarchy.sql

COMMIT;

-- After loading many embeddings, run:
-- ANALYZE document_embeddings;
