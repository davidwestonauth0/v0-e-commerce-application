import type { LogoutToken, SessionData, SessionDataStore } from "@auth0/nextjs-auth0/types"
import { createServiceRoleClient } from "@/lib/supabase/service-role"

// Mirrors the SDK's default `absoluteDuration` (3 days). Session rows are
// re-extended by this much on every write, matching the SDK's TTL contract.
// Keep in sync if `session.absoluteDuration` is ever overridden in lib/auth0.ts.
const SESSION_TTL_SECONDS = 3 * 24 * 60 * 60

function futureExpiry(): string {
  return new Date(Date.now() + SESSION_TTL_SECONDS * 1000).toISOString()
}

export const authSessionStore: SessionDataStore = {
  async get(id) {
    const supabase = createServiceRoleClient()
    const { data: row } = await supabase
      .from("auth_sessions")
      .select("data, expires_at")
      .eq("id", id)
      .maybeSingle()

    if (!row) return null

    if (new Date(row.expires_at).getTime() <= Date.now()) {
      await supabase.from("auth_sessions").delete().eq("id", id)
      return null
    }

    return row.data as SessionData
  },

  async set(id, session) {
    const supabase = createServiceRoleClient()
    await supabase.from("auth_sessions").upsert({
      id,
      sub: session.user.sub,
      sid: session.internal.sid,
      data: session,
      expires_at: futureExpiry(),
    })
  },

  async update(id, session) {
    const supabase = createServiceRoleClient()
    const { data: rows } = await supabase
      .from("auth_sessions")
      .update({
        sub: session.user.sub,
        sid: session.internal.sid,
        data: session,
        expires_at: futureExpiry(),
      })
      .eq("id", id)
      .select("id")

    return Boolean(rows && rows.length > 0)
  },

  async delete(id) {
    const supabase = createServiceRoleClient()
    await supabase.from("auth_sessions").delete().eq("id", id)
  },

  async deleteByLogoutToken(logoutToken: LogoutToken) {
    const supabase = createServiceRoleClient()
    if (logoutToken.sid) {
      await supabase.from("auth_sessions").delete().eq("sid", logoutToken.sid)
    } else if (logoutToken.sub) {
      await supabase.from("auth_sessions").delete().eq("sub", logoutToken.sub)
    }
  },
}
