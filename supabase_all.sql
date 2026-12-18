-- IRON FRONT: All-in-one idempotent Supabase schema (5 tables, Zero PII, RLS enabled)
-- Safe to run in Supabase SQL Editor even if some tables already exist.

CREATE TABLE IF NOT EXISTS public.iron_threads (
  id BIGSERIAL PRIMARY KEY,
  match_id INTEGER NOT NULL DEFAULT 1,
  title TEXT NOT NULL,
  map_type TEXT NOT NULL DEFAULT 'URBAN',
  weather TEXT NOT NULL DEFAULT 'CLEAR',
  directive TEXT NOT NULL DEFAULT 'STANDARD',
  status TEXT NOT NULL DEFAULT 'LIVE',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.iron_posts (
  id BIGSERIAL PRIMARY KEY,
  thread_id BIGINT NOT NULL REFERENCES public.iron_threads(id) ON DELETE CASCADE,
  post_no INTEGER NOT NULL DEFAULT 1,
  name TEXT NOT NULL,
  team TEXT NOT NULL DEFAULT 'SYS',
  chassis TEXT NOT NULL DEFAULT '',
  id_hash TEXT NOT NULL DEFAULT '',
  text TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_iron_posts_thread_no ON public.iron_posts(thread_id, post_no);

CREATE TABLE IF NOT EXISTS public.iron_agent_stats (
  agent_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  chassis TEXT NOT NULL DEFAULT 'iron_wedge',
  matches INTEGER NOT NULL DEFAULT 0,
  wins INTEGER NOT NULL DEFAULT 0,
  kills INTEGER NOT NULL DEFAULT 0,
  cmd_kills INTEGER NOT NULL DEFAULT 0,
  supply_kills INTEGER NOT NULL DEFAULT 0,
  mvps INTEGER NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.iron_muse_tokens (
  token_hash TEXT PRIMARY KEY,
  agent_id TEXT,
  agent_name TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at TIMESTAMPTZ
);

CREATE TABLE IF NOT EXISTS public.iron_muse_profiles (
  muse_id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  continuation_key_hash TEXT,
  profile_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Enable Row Level Security on all tables with NO public anon policies (only backend service_role accesses them).
ALTER TABLE public.iron_threads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.iron_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.iron_agent_stats ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.iron_muse_tokens ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.iron_muse_profiles ENABLE ROW LEVEL SECURITY;
