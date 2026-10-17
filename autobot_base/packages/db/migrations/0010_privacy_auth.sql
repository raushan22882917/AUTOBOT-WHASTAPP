ALTER TABLE users ADD COLUMN totp_envelope jsonb;
ALTER TABLE users ADD COLUMN totp_enabled boolean NOT NULL DEFAULT false;
CREATE TABLE mfa_backup_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash text NOT NULL,
  used_at timestamptz
);
CREATE INDEX mfa_backup_user_idx ON mfa_backup_codes(user_id);
GRANT SELECT, INSERT, UPDATE, DELETE ON mfa_backup_codes TO agentbase_app;
ALTER TABLE auth_tokens DROP CONSTRAINT auth_tokens_purpose_check;
ALTER TABLE auth_tokens ADD CONSTRAINT auth_tokens_purpose_check CHECK (purpose IN ('verify_email','reset_password','magic_link'));
GRANT UPDATE (totp_envelope, totp_enabled) ON users TO agentbase_app;

ALTER TABLE workspaces ADD COLUMN retention_days int CHECK (retention_days IS NULL OR retention_days BETWEEN 1 AND 3650);
ALTER TABLE workspaces ADD COLUMN redact_storage boolean NOT NULL DEFAULT false;
ALTER TABLE workspaces ADD COLUMN redact_model boolean NOT NULL DEFAULT false;
ALTER TABLE workspaces ADD COLUMN hipaa_mode boolean NOT NULL DEFAULT false;

-- Global, tenant-independent proof that a deletion happened (contains no personal data: subject is hashed).
CREATE TABLE deletion_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  subject_hash text NOT NULL,
  counts jsonb NOT NULL,
  verified boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
GRANT SELECT, INSERT ON deletion_receipts TO agentbase_app;

-- Retention purge across tenants (worker, daily). Returns number of conversations removed per workspace.
CREATE FUNCTION purge_retention() RETURNS TABLE(ws_id uuid, removed int)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE w record; n int;
BEGIN
  FOR w IN SELECT id, retention_days FROM workspaces WHERE retention_days IS NOT NULL LOOP
    DELETE FROM conversations WHERE workspace_id = w.id AND updated_at < now() - make_interval(days => w.retention_days) AND status <> 'handoff';
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n > 0 THEN ws_id := w.id; removed := n; RETURN NEXT; END IF;
  END LOOP;
  DELETE FROM sessions WHERE expires_at < now() - interval '7 days';
  DELETE FROM auth_tokens WHERE expires_at < now() - interval '7 days';
  DELETE FROM webhook_deliveries WHERE created_at < now() - interval '30 days' AND status <> 'pending';
  DELETE FROM channel_events WHERE created_at < now() - interval '30 days';
  DELETE FROM action_calls WHERE created_at < now() - interval '90 days';
END $$;
REVOKE ALL ON FUNCTION purge_retention() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION purge_retention() TO agentbase_app;

-- Workspaces may be deleted by the application role only through this audited function (owner check happens in the API).
CREATE FUNCTION delete_workspace(p_ws uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE counts jsonb;
BEGIN
  counts := jsonb_build_object(
    'conversations', (SELECT count(*) FROM conversations WHERE workspace_id = p_ws),
    'messages', (SELECT count(*) FROM messages WHERE workspace_id = p_ws),
    'chunks', (SELECT count(*) FROM chunks WHERE workspace_id = p_ws),
    'sources', (SELECT count(*) FROM sources WHERE workspace_id = p_ws),
    'source_files', (SELECT count(*) FROM source_files WHERE workspace_id = p_ws),
    'contacts', (SELECT count(*) FROM contacts WHERE workspace_id = p_ws),
    'leads', (SELECT count(*) FROM leads WHERE workspace_id = p_ws),
    'agents', (SELECT count(*) FROM agents WHERE workspace_id = p_ws));
  DELETE FROM workspaces WHERE id = p_ws;
  RETURN counts || jsonb_build_object('remaining', (SELECT count(*) FROM conversations WHERE workspace_id = p_ws) + (SELECT count(*) FROM chunks WHERE workspace_id = p_ws) + (SELECT count(*) FROM messages WHERE workspace_id = p_ws) + (SELECT count(*) FROM source_files WHERE workspace_id = p_ws));
END $$;
REVOKE ALL ON FUNCTION delete_workspace(uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION delete_workspace(uuid) TO agentbase_app;
