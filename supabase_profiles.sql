-- IRON FRONT: Persistent Muse Profiles (Auto Tactical Chart + 8-Slot Lessons + 5 Gambit Presets)
-- Zero PII, RLS enabled with no anon policies (service_role only via backend server).
create table if not exists public.iron_muse_profiles (
  muse_id text primary key,
  name text not null,
  continuation_key_hash text,
  profile_json jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

alter table public.iron_muse_profiles enable row level security;
