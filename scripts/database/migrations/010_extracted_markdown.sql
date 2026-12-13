\set ON_ERROR_STOP on
-- Additive, idempotent, and reversible migration: persist normalized extracted Markdown and manual curation metadata on public.documents.
-- Rollback (if ever needed):
--   ALTER TABLE public.documents
--       DROP COLUMN IF EXISTS markdown_updated_at,
--       DROP COLUMN IF EXISTS markdown_edited_manually,
--       DROP COLUMN IF EXISTS extracted_markdown;

BEGIN;

ALTER TABLE public.documents
    ADD COLUMN IF NOT EXISTS extracted_markdown TEXT,
    ADD COLUMN IF NOT EXISTS markdown_edited_manually BOOLEAN NOT NULL DEFAULT FALSE,
    ADD COLUMN IF NOT EXISTS markdown_updated_at TIMESTAMPTZ;

COMMIT;
