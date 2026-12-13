-- Run inside a transaction, either run_all.sql or psql -1 -v ON_ERROR_STOP=1.
-- Additive, idempotent, and reversible migration: document lifecycle status and versioning columns on public.documents.
-- Rollback (if ever needed):
--   DROP INDEX IF EXISTS public.documents_version_group_single_active_uidx;
--   DROP INDEX IF EXISTS public.documents_version_group_number_idx;
--   DROP INDEX IF EXISTS public.documents_tenant_lifecycle_status_idx;
--   ALTER TABLE public.documents
--       DROP CONSTRAINT IF EXISTS documents_version_number_check,
--       DROP CONSTRAINT IF EXISTS documents_lifecycle_status_check,
--       DROP COLUMN IF EXISTS version_note,
--       DROP COLUMN IF EXISTS supersedes_document_id,
--       DROP COLUMN IF EXISTS version_number,
--       DROP COLUMN IF EXISTS version_group_id,
--       DROP COLUMN IF EXISTS lifecycle_status;

ALTER TABLE public.documents
    ADD COLUMN IF NOT EXISTS lifecycle_status TEXT NOT NULL DEFAULT 'ACTIVE',
    ADD COLUMN IF NOT EXISTS version_group_id TEXT,
    ADD COLUMN IF NOT EXISTS version_number INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN IF NOT EXISTS supersedes_document_id TEXT REFERENCES public.documents(document_id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS version_note TEXT;

UPDATE public.documents
SET version_group_id = document_id
WHERE version_group_id IS NULL OR btrim(version_group_id) = '';

ALTER TABLE public.documents
    ALTER COLUMN version_group_id SET DEFAULT gen_random_uuid()::text,
    ALTER COLUMN version_group_id SET NOT NULL;

DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.documents'::regclass
          AND conname = 'documents_lifecycle_status_check'
    ) THEN
        ALTER TABLE public.documents
            ADD CONSTRAINT documents_lifecycle_status_check
            CHECK (lifecycle_status IN ('DRAFT', 'ACTIVE', 'SUPERSEDED'));
    END IF;

    IF NOT EXISTS (
        SELECT 1 FROM pg_constraint
        WHERE conrelid = 'public.documents'::regclass
          AND conname = 'documents_version_number_check'
    ) THEN
        ALTER TABLE public.documents
            ADD CONSTRAINT documents_version_number_check
            CHECK (version_number >= 1);
    END IF;
END
$$;

CREATE INDEX IF NOT EXISTS documents_tenant_lifecycle_status_idx
    ON public.documents (tenant_id, lifecycle_status, status);

CREATE INDEX IF NOT EXISTS documents_version_group_number_idx
    ON public.documents (version_group_id, version_number DESC);

CREATE UNIQUE INDEX IF NOT EXISTS documents_version_group_single_active_uidx
    ON public.documents (version_group_id)
    WHERE lifecycle_status = 'ACTIVE';
