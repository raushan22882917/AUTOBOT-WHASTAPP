ALTER TABLE agents ADD COLUMN published boolean NOT NULL DEFAULT false;
ALTER TABLE agents ADD COLUMN published_at timestamptz;
CREATE INDEX agents_published_idx ON agents(workspace_id) WHERE published;
