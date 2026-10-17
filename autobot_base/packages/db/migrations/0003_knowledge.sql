ALTER TABLE workspaces ADD COLUMN plan text NOT NULL DEFAULT 'free' CHECK (plan IN ('free','standard','pro','enterprise'));

CREATE TABLE sources (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  agent_id uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  type text NOT NULL CHECK (type IN ('text','qa','url','crawl','file')),
  title text NOT NULL,
  config jsonb NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','fetching','parsing','chunking','embedding','ready','failed')),
  progress int NOT NULL DEFAULT 0,
  error text,
  char_count int NOT NULL DEFAULT 0,
  chunk_count int NOT NULL DEFAULT 0,
  recrawl_interval text CHECK (recrawl_interval IN ('daily','weekly')),
  next_crawl_at timestamptz,
  last_ingested_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX sources_ws_agent_idx ON sources(workspace_id, agent_id, created_at DESC);
CREATE INDEX sources_due_idx ON sources(next_crawl_at) WHERE next_crawl_at IS NOT NULL;

CREATE TABLE source_files (
  source_id uuid PRIMARY KEY REFERENCES sources(id) ON DELETE CASCADE,
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  filename text NOT NULL,
  mime text NOT NULL,
  bytes bytea NOT NULL
);

CREATE TABLE chunks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  workspace_id uuid NOT NULL REFERENCES workspaces(id) ON DELETE CASCADE,
  agent_id uuid NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
  source_id uuid NOT NULL REFERENCES sources(id) ON DELETE CASCADE,
  ordinal int NOT NULL,
  content text NOT NULL,
  content_hash text NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}',
  embedding vector(384) NOT NULL,
  tsv tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (source_id, content_hash)
);
CREATE INDEX chunks_agent_idx ON chunks(workspace_id, agent_id);
CREATE INDEX chunks_tsv_idx ON chunks USING gin(tsv);
CREATE INDEX chunks_embedding_idx ON chunks USING hnsw (embedding vector_cosine_ops);

ALTER TABLE sources ENABLE ROW LEVEL SECURITY;
ALTER TABLE source_files ENABLE ROW LEVEL SECURITY;
ALTER TABLE chunks ENABLE ROW LEVEL SECURITY;
CREATE POLICY sources_all ON sources FOR ALL USING (workspace_id = app_ws()) WITH CHECK (workspace_id = app_ws());
CREATE POLICY source_files_all ON source_files FOR ALL USING (workspace_id = app_ws()) WITH CHECK (workspace_id = app_ws());
CREATE POLICY chunks_all ON chunks FOR ALL USING (workspace_id = app_ws()) WITH CHECK (workspace_id = app_ws());

-- Scheduler needs a cross-tenant view of due re-crawls; exposes only ids.
CREATE FUNCTION due_sources(p_limit int DEFAULT 50) RETURNS TABLE(source_id uuid, ws_id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp AS $$
  SELECT id, workspace_id FROM sources
   WHERE next_crawl_at IS NOT NULL AND next_crawl_at <= now() AND status IN ('ready','failed')
   ORDER BY next_crawl_at LIMIT p_limit
$$;
REVOKE ALL ON FUNCTION due_sources(int) FROM PUBLIC;

GRANT SELECT, INSERT, UPDATE, DELETE ON sources, source_files, chunks TO agentbase_app;
GRANT EXECUTE ON FUNCTION due_sources(int) TO agentbase_app;
