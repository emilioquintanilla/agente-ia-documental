-- Migration 012: Add idempotent is_active flag to public.tenant_areas and public.tenant_groups.
-- auth_runtime already holds SELECT, INSERT, UPDATE, DELETE on both tables; no GRANT changes needed.

ALTER TABLE public.tenant_areas
    ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;

ALTER TABLE public.tenant_groups
    ADD COLUMN IF NOT EXISTS is_active BOOLEAN NOT NULL DEFAULT TRUE;
