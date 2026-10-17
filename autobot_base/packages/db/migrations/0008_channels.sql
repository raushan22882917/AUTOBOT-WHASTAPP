CREATE TABLE channels (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  agent_id uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('telegram','slack','whatsapp','messenger','email','twilio_voice')),
  name text NOT NULL,
  config jsonb NOT NULL DEFAULT '{}',
  webhook_token text NOT NULL UNIQUE,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE channel_threads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  channel_id uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  external_id text NOT NULL,
  external_user text NOT NULL,
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  meta jsonb NOT NULL DEFAULT '{}',
  UNIQUE (channel_id, external_id)
);
CREATE INDEX channel_threads_conv_idx ON channel_threads(conversation_id);
CREATE TABLE channel_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  channel_id uuid NOT NULL REFERENCES channels(id) ON DELETE CASCADE,
  direction text NOT NULL CHECK (direction IN ('in','out')),
  status text NOT NULL,
  error text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX channel_events_idx ON channel_events(channel_id, created_at DESC);

-- Webhooks arrive without any tenant context; the unguessable token is the credential.
CREATE FUNCTION channel_by_token(p_type text, p_token text) RETURNS TABLE(channel_id uuid, ws_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT id, workspace_id FROM channels WHERE type = p_type AND webhook_token = p_token AND enabled
$$;
REVOKE ALL ON FUNCTION channel_by_token(text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION channel_by_token(text, text) TO agentbase_app;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['channels','channel_threads','channel_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL USING (workspace_id = app_ws()) WITH CHECK (workspace_id = app_ws())', t || '_all', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO agentbase_app', t);
  END LOOP;
END $$;
