BEGIN;

SET LOCAL ROLE embedding_runtime;

DO $$
DECLARE
    fixture_id text;
BEGIN
    IF has_schema_privilege(current_user, 'public', 'CREATE')
       OR has_table_privilege(current_user, 'public.auth_user', 'SELECT')
       OR has_table_privilege(current_user, 'public.chat_messages', 'SELECT')
       OR has_table_privilege(current_user, 'public.documents', 'DELETE')
       OR has_column_privilege(current_user, 'public.documents', 'owner_user_id', 'UPDATE')
       OR has_column_privilege(current_user, 'public.documents', 'storage_path', 'UPDATE')
       OR has_column_privilege(current_user, 'public.documents', 'metadata', 'UPDATE')
       OR has_any_column_privilege(current_user, 'public.document_embeddings', 'UPDATE')
       OR has_column_privilege(current_user, 'public.tenant_integrations', 'secrets_encrypted', 'SELECT')
       OR has_column_privilege(current_user, 'public.tenant_integrations', 'updated_by_user_id', 'SELECT')
       OR has_table_privilege(current_user, 'public.tenant_integrations', 'INSERT')
       OR has_table_privilege(current_user, 'public.tenant_integrations', 'UPDATE')
       OR has_table_privilege(current_user, 'public.tenant_integrations', 'DELETE')
       OR has_column_privilege(current_user, 'public.audit_logs', 'action', 'SELECT, UPDATE')
       OR has_table_privilege(current_user, 'public.audit_logs', 'DELETE') THEN
        RAISE EXCEPTION 'embedding_runtime exceeds its permissions';
    END IF;

    PERFORM tenant_id, provider, status, config FROM public.tenant_integrations LIMIT 1;

    INSERT INTO public.documents (
        filename, storage_path, mime_type,
        extracted_markdown, markdown_edited_manually, markdown_updated_at,
        lifecycle_status, version_number, version_note
    )
    VALUES ('fixture.txt', 'fixture.txt', 'text/plain', NULL, FALSE, NULL, 'DRAFT', 1, 'Synthetic initial draft')
    RETURNING document_id INTO fixture_id;
    PERFORM document_id, extracted_markdown, markdown_edited_manually, markdown_updated_at,
            lifecycle_status, version_group_id, version_number, supersedes_document_id, version_note
    FROM public.documents WHERE document_id = fixture_id FOR NO KEY UPDATE NOWAIT;
    INSERT INTO public.document_embeddings (document_id, chunk_index, chunk_content, embedding)
    VALUES (fixture_id, 0, 'Synthetic chunk', array_fill(1.0::real, ARRAY[384])::vector);
    UPDATE public.documents
    SET filename = 'fixture-renamed.txt',
        status = 'PROCESSED',
        document_profile = '{"schema_version": 1, "official_title": "Synthetic"}'::jsonb,
        extracted_markdown = '# Synthetic heading',
        markdown_edited_manually = TRUE,
        markdown_updated_at = NOW(),
        lifecycle_status = 'ACTIVE',
        version_group_id = fixture_id,
        version_note = 'Promoted in verification'
    WHERE document_id = fixture_id;
    INSERT INTO public.audit_logs (action, resource_type, resource_id, metadata)
    VALUES ('DOCUMENT_MARKDOWN_EDITED', 'document', fixture_id, '{}'::jsonb);
    DELETE FROM public.document_embeddings WHERE document_id = fixture_id;
END
$$;

ROLLBACK;
