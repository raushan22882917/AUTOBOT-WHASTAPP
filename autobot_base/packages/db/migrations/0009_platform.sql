CREATE TABLE webhooks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  url text NOT NULL,
  events text[] NOT NULL,
  secret_envelope jsonb NOT NULL,
  enabled boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE webhook_deliveries (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  webhook_id uuid NOT NULL REFERENCES webhooks(id) ON DELETE CASCADE,
  event text NOT NULL,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','success','failed')),
  attempts int NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  response_status int,
  error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  delivered_at timestamptz
);
CREATE INDEX webhook_deliveries_due_idx ON webhook_deliveries(next_attempt_at) WHERE status = 'pending';
CREATE INDEX webhook_deliveries_hook_idx ON webhook_deliveries(webhook_id, created_at DESC);

ALTER TABLE workspaces ADD COLUMN stripe_customer_id text;
ALTER TABLE workspaces ADD COLUMN stripe_subscription_id text;
ALTER TABLE workspaces ADD COLUMN plan_status text NOT NULL DEFAULT 'active' CHECK (plan_status IN ('active','past_due','canceled'));
ALTER TABLE workspaces ADD COLUMN spend_cap_credits int;
CREATE INDEX workspaces_stripe_idx ON workspaces(stripe_customer_id) WHERE stripe_customer_id IS NOT NULL;

-- Cross-tenant helpers (ids only).
CREATE FUNCTION claim_due_deliveries(p_limit int DEFAULT 25) RETURNS TABLE(delivery_id uuid, ws_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE webhook_deliveries d SET next_attempt_at = now() + interval '2 minutes'
   WHERE d.id IN (SELECT id FROM webhook_deliveries WHERE status = 'pending' AND next_attempt_at <= now() ORDER BY next_attempt_at LIMIT p_limit FOR UPDATE SKIP LOCKED)
  RETURNING d.id, d.workspace_id
$$;
CREATE FUNCTION workspace_by_stripe_customer(p_customer text) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$ SELECT id FROM workspaces WHERE stripe_customer_id = p_customer $$;
CREATE FUNCTION set_workspace_billing(p_ws uuid, p_plan text, p_customer text, p_sub text, p_status text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE workspaces SET plan = coalesce(p_plan, plan), stripe_customer_id = coalesce(p_customer, stripe_customer_id), stripe_subscription_id = coalesce(p_sub, stripe_subscription_id), plan_status = coalesce(p_status, plan_status) WHERE id = p_ws
$$;
REVOKE ALL ON FUNCTION claim_due_deliveries(int), workspace_by_stripe_customer(text), set_workspace_billing(uuid,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION claim_due_deliveries(int), workspace_by_stripe_customer(text), set_workspace_billing(uuid,text,text,text,text) TO agentbase_app;

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['webhooks','webhook_deliveries'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL USING (workspace_id = app_ws()) WITH CHECK (workspace_id = app_ws())', t || '_all', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO agentbase_app', t);
  END LOOP;
END $$;
GRANT UPDATE (stripe_customer_id) ON workspaces TO agentbase_app;
