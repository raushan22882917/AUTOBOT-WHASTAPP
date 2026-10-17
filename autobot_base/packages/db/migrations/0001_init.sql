-- Foundation schema. Tenant tables carry workspace_id and are protected by RLS keyed on
-- the transaction-local settings app.workspace_id / app.user_id (set by withTenant()).
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS citext;

CREATE FUNCTION app_ws() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.workspace_id', true), '')::uuid $$;
CREATE FUNCTION app_user() RETURNS uuid LANGUAGE sql STABLE AS
  $$ SELECT nullif(current_setting('app.user_id', true), '')::uuid $$;

CREATE TYPE member_role AS ENUM ('owner','admin','agent_editor','support_agent','viewer');

-- Global identity tables (no workspace_id; always queried by unique token/email/id).
CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email citext NOT NULL UNIQUE,
  name text NOT NULL DEFAULT '',
  password_hash text NOT NULL,
  email_verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  ip text,
  user_agent text,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_user_idx ON sessions(user_id);
CREATE TABLE auth_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('verify_email','reset_password')),
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Tenant tables.
CREATE TABLE workspaces (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  slug text NOT NULL UNIQUE CHECK (slug ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE members (
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role member_role NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (workspace_id, user_id)
);
CREATE INDEX members_user_idx ON members(user_id);
CREATE TABLE invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  email citext NOT NULL,
  role member_role NOT NULL CHECK (role <> 'owner'),
  token_hash text NOT NULL UNIQUE,
  invited_by uuid REFERENCES users(id) ON DELETE SET NULL,
  expires_at timestamptz NOT NULL,
  accepted_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE api_keys (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  prefix text NOT NULL UNIQUE,
  key_hash text NOT NULL,
  scopes text[] NOT NULL,
  created_by uuid REFERENCES users(id) ON DELETE SET NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX api_keys_ws_idx ON api_keys(workspace_id);
CREATE TABLE agents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  name text NOT NULL,
  instructions text NOT NULL DEFAULT '',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agents_ws_idx ON agents(workspace_id, created_at DESC, id);
CREATE TABLE audit_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  actor_user_id uuid,
  actor_api_key_id uuid,
  action text NOT NULL,
  target text,
  metadata jsonb NOT NULL DEFAULT '{}',
  ip text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_ws_idx ON audit_logs(workspace_id, created_at DESC);

-- Row-level security. The migration/owner role owns the tables and bypasses RLS (it is used only
-- for migrations and the SECURITY DEFINER functions below). The app role is subject to it and
-- sees nothing when no tenant context is set (fail closed).
ALTER TABLE workspaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE members ENABLE ROW LEVEL SECURITY;
ALTER TABLE invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE api_keys ENABLE ROW LEVEL SECURITY;
ALTER TABLE agents ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY members_select ON members FOR SELECT
  USING (workspace_id = app_ws() OR user_id = app_user());
CREATE POLICY members_write ON members FOR ALL
  USING (workspace_id = app_ws()) WITH CHECK (workspace_id = app_ws());

CREATE POLICY workspaces_select ON workspaces FOR SELECT
  USING (id = app_ws() OR id IN (SELECT workspace_id FROM members WHERE user_id = app_user()));
CREATE POLICY workspaces_update ON workspaces FOR UPDATE
  USING (id = app_ws()) WITH CHECK (id = app_ws());

CREATE POLICY invitations_all ON invitations FOR ALL
  USING (workspace_id = app_ws()) WITH CHECK (workspace_id = app_ws());
CREATE POLICY api_keys_all ON api_keys FOR ALL
  USING (workspace_id = app_ws()) WITH CHECK (workspace_id = app_ws());
CREATE POLICY agents_all ON agents FOR ALL
  USING (workspace_id = app_ws()) WITH CHECK (workspace_id = app_ws());
-- Audit log is append-only for the app role.
CREATE POLICY audit_select ON audit_logs FOR SELECT USING (workspace_id = app_ws());
CREATE POLICY audit_insert ON audit_logs FOR INSERT WITH CHECK (workspace_id = app_ws());

-- Cross-tenant operations that cannot be expressed under RLS run as SECURITY DEFINER functions
-- with a pinned search_path and narrow, explicit semantics.
CREATE FUNCTION create_workspace(p_user uuid, p_name text, p_slug text) RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE ws uuid;
BEGIN
  INSERT INTO workspaces(name, slug) VALUES (p_name, p_slug) RETURNING id INTO ws;
  INSERT INTO members(workspace_id, user_id, role) VALUES (ws, p_user, 'owner');
  INSERT INTO audit_logs(workspace_id, actor_user_id, action, target)
    VALUES (ws, p_user, 'workspace.created', ws::text);
  RETURN ws;
END $$;

CREATE FUNCTION accept_invitation(p_token_hash text, p_user uuid, p_email text)
RETURNS TABLE(out_workspace_id uuid, out_role member_role)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE inv invitations%ROWTYPE;
BEGIN
  SELECT * INTO inv FROM invitations i
   WHERE i.token_hash = p_token_hash AND i.accepted_at IS NULL AND i.expires_at > now()
     AND i.email = p_email FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;
  INSERT INTO members(workspace_id, user_id, role) VALUES (inv.workspace_id, p_user, inv.role)
    ON CONFLICT (workspace_id, user_id) DO NOTHING;
  UPDATE invitations SET accepted_at = now() WHERE id = inv.id;
  INSERT INTO audit_logs(workspace_id, actor_user_id, action, target, metadata)
    VALUES (inv.workspace_id, p_user, 'invitation.accepted', inv.id::text, jsonb_build_object('role', inv.role));
  out_workspace_id := inv.workspace_id; out_role := inv.role; RETURN NEXT;
END $$;

CREATE FUNCTION auth_api_key(p_prefix text)
RETURNS TABLE(id uuid, workspace_id uuid, key_hash text, scopes text[])
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT k.id, k.workspace_id, k.key_hash, k.scopes FROM api_keys k
   WHERE k.prefix = p_prefix AND k.revoked_at IS NULL
$$;

REVOKE ALL ON FUNCTION create_workspace(uuid,text,text), accept_invitation(text,uuid,text), auth_api_key(text) FROM PUBLIC;
