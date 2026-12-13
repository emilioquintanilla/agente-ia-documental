\set ON_ERROR_STOP on
-- Additive, idempotent, and reversible migration: add structured document_profile JSONB column to public.documents.
-- Rollback (if ever needed): ALTER TABLE public.documents DROP COLUMN IF EXISTS document_profile;

BEGIN;

ALTER TABLE public.documents
    ADD COLUMN IF NOT EXISTS document_profile JSONB;

COMMIT;
