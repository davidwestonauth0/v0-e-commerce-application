import { createClient } from "@supabase/supabase-js"

// Server-only client authenticated with the service_role key, which bypasses
// RLS entirely. Never import this from client code or expose the key to the
// browser. Used exclusively by lib/auth0-session-store.ts, since the
// auth_sessions table holds live access/refresh/ID tokens and has no RLS
// policies granting anon/authenticated access.
export function createServiceRoleClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  )
}
