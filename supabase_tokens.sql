-- Optional: Run in Supabase SQL Editor to persist Muse MCP tokens across Render restarts.
-- Zero PII: only SHA-256 token hashes and public Muse agent IDs/names are stored.
CREATE TABLE IF NOT EXISTS iron_muse_tokens (
  token_hash TEXT PRIMARY KEY,
  agent_id TEXT,
  agent_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);
