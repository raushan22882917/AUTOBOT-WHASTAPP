ALTER TABLE workspaces ADD COLUMN billing_provider text CHECK (billing_provider IN ('stripe','razorpay'));
ALTER TABLE workspaces ADD COLUMN razorpay_subscription_id text;
ALTER TABLE workspaces ADD COLUMN gstin text;
ALTER TABLE workspaces ADD COLUMN legal_name text;
ALTER TABLE workspaces ADD COLUMN billing_address text;
ALTER TABLE workspaces ADD COLUMN billing_state_code text;
CREATE INDEX workspaces_rp_sub_idx ON workspaces(razorpay_subscription_id) WHERE razorpay_subscription_id IS NOT NULL;

-- Non-expiring purchased credits (top-ups). Consumed only after the monthly plan allowance is used up.
CREATE TABLE credit_grants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  credits int NOT NULL CHECK (credits > 0),
  remaining numeric(12,3) NOT NULL,
  source text NOT NULL,
  external_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (workspace_id, external_id)
);
CREATE INDEX credit_grants_ws_idx ON credit_grants(workspace_id, created_at) WHERE remaining > 0;

CREATE SEQUENCE invoice_seq START 1;
CREATE TABLE invoices (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  number text NOT NULL UNIQUE,
  provider text NOT NULL,
  external_id text NOT NULL,
  description text NOT NULL,
  base_paise bigint NOT NULL,
  cgst_paise bigint NOT NULL DEFAULT 0,
  sgst_paise bigint NOT NULL DEFAULT 0,
  igst_paise bigint NOT NULL DEFAULT 0,
  total_paise bigint NOT NULL,
  buyer jsonb NOT NULL,
  seller jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (provider, external_id)
);
CREATE INDEX invoices_ws_idx ON invoices(workspace_id, created_at DESC);

DO $$ DECLARE t text; BEGIN
  FOREACH t IN ARRAY ARRAY['credit_grants','invoices'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY %I ON %I FOR ALL USING (workspace_id = app_ws()) WITH CHECK (workspace_id = app_ws())', t || '_all', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO agentbase_app', t);
  END LOOP;
END $$;
GRANT USAGE ON SEQUENCE invoice_seq TO agentbase_app;
GRANT UPDATE (billing_provider, razorpay_subscription_id, gstin, legal_name, billing_address, billing_state_code) ON workspaces TO agentbase_app;

CREATE FUNCTION workspace_by_razorpay_sub(p_sub text) RETURNS uuid
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$ SELECT id FROM workspaces WHERE razorpay_subscription_id = p_sub $$;
CREATE FUNCTION set_workspace_billing_rp(p_ws uuid, p_plan text, p_sub text, p_status text) RETURNS void
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  UPDATE workspaces SET billing_provider = 'razorpay', plan = coalesce(p_plan, plan), razorpay_subscription_id = coalesce(p_sub, razorpay_subscription_id), plan_status = coalesce(p_status, plan_status) WHERE id = p_ws
$$;
REVOKE ALL ON FUNCTION workspace_by_razorpay_sub(text), set_workspace_billing_rp(uuid,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION workspace_by_razorpay_sub(text), set_workspace_billing_rp(uuid,text,text,text) TO agentbase_app;

-- Atomically spends purchased credits (oldest first) once the monthly allowance is exhausted. Returns how much was NOT covered.
CREATE FUNCTION consume_grants(p_ws uuid, p_amount numeric) RETURNS numeric
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE g record; need numeric := p_amount; take numeric;
BEGIN
  FOR g IN SELECT id, remaining FROM credit_grants WHERE workspace_id = p_ws AND remaining > 0 ORDER BY created_at FOR UPDATE LOOP
    EXIT WHEN need <= 0;
    take := LEAST(g.remaining, need);
    UPDATE credit_grants SET remaining = remaining - take WHERE id = g.id;
    need := need - take;
  END LOOP;
  RETURN need;
END $$;
REVOKE ALL ON FUNCTION consume_grants(uuid, numeric) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION consume_grants(uuid, numeric) TO agentbase_app;
