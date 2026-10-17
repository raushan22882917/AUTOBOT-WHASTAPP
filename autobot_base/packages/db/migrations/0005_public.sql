ALTER TABLE agents ADD COLUMN identity_secret text NOT NULL DEFAULT replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', '');
ALTER TABLE conversations ADD COLUMN visitor_id text;
CREATE INDEX conversations_visitor_idx ON conversations(agent_id, visitor_id) WHERE visitor_id IS NOT NULL;

-- Public entry also needs the identity secret and config; only exposed to the server, never via the API.
DROP FUNCTION agent_by_public_key(text);
CREATE FUNCTION agent_by_public_key(p_key text) RETURNS TABLE(agent_id uuid, ws_id uuid, identity_secret text)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT id, workspace_id, identity_secret FROM agents WHERE public_key = p_key
$$;
REVOKE ALL ON FUNCTION agent_by_public_key(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION agent_by_public_key(text) TO agentbase_app;
