-- Auth0 session store, backing @auth0/nextjs-auth0's stateful SessionDataStore
-- interface so back-channel logout (deleteByLogoutToken) can work.
CREATE TABLE IF NOT EXISTS auth_sessions (
  id TEXT PRIMARY KEY,
  sub TEXT NOT NULL,
  sid TEXT,
  data JSONB NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Enable RLS with no policies: anon/authenticated get zero access by
-- default. Only the service_role key (used exclusively server-side by
-- lib/supabase/service-role.ts) can read/write — it bypasses RLS entirely.
ALTER TABLE auth_sessions ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_auth_sessions_sub ON auth_sessions(sub);
CREATE INDEX IF NOT EXISTS idx_auth_sessions_sid ON auth_sessions(sid);
