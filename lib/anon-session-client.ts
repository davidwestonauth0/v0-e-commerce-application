// Browser-side calls to Auth0's (beta) Anonymous Sessions API, made directly
// against the Auth0 domain rather than proxied through our server. This is
// required for the cookie-based handoff to /authorize to work at all: Auth0
// can only set its own-domain session cookie in the browser if the browser
// itself calls Auth0 directly — a server-to-server call's Set-Cookie can
// never land on Auth0's domain via our own response.
//
// Uses a dedicated public (no client_secret) Auth0 Application, since this
// app's main login client is confidential and its secret must never reach
// the browser. Configure NEXT_PUBLIC_AUTH0_DOMAIN and
// NEXT_PUBLIC_AUTH0_ANONYMOUS_CLIENT_ID once that client exists and has
// Anonymous Sessions enabled — until then these calls are silently skipped.
//
// Response field names (session_token/access_token) and the /anonymous/logout
// request shape are best-effort per Auth0's (currently sparse) docs, pending
// further live verification.

const ANON_SESSION_STORAGE_KEY = "auth0_anon_session_token"
const ANON_ACCESS_TOKEN_STORAGE_KEY = "auth0_anon_access_token"

// Requests an access token scoped for the orders API, mirroring the audience
// and (read-only subset of the) scope lib/auth0.ts uses for authenticated
// checkout — so a guest's anon access_token can call the same /api/orders
// resource server once guest checkout is wired to use it.
const ANON_SESSION_SCOPE = "orders:read orders:write"

function getDomain(): string {
  return (process.env.NEXT_PUBLIC_AUTH0_DOMAIN || "").replace(/^https?:\/\//, "").replace(/\/+$/, "")
}

function getClientId(): string {
  return process.env.NEXT_PUBLIC_AUTH0_ANONYMOUS_CLIENT_ID || ""
}

function getAudience(): string {
  // Exposed to the client bundle under this same name via next.config.mjs's
  // `env` field (not NEXT_PUBLIC_-prefixed — it's the existing server-side
  // var name, just made available client-side too).
  return process.env.ORDERS_AUDIENCE || ""
}

export function getStoredAnonymousSessionToken(): string | null {
  if (typeof window === "undefined") return null
  return window.localStorage.getItem(ANON_SESSION_STORAGE_KEY)
}

export function clearAnonymousSessionToken(): void {
  if (typeof window === "undefined") return
  window.localStorage.removeItem(ANON_SESSION_STORAGE_KEY)
  window.localStorage.removeItem(ANON_ACCESS_TOKEN_STORAGE_KEY)
}

// The orders-scoped access token for the current anonymous session, if any
// (requires NEXT_PUBLIC_ORDERS_AUDIENCE to be set). Short-lived — callers
// should treat a missing/expired token as "call syncAnonymousSession again".
export function getStoredAnonymousAccessToken(): string | null {
  if (typeof window === "undefined") return null
  return window.localStorage.getItem(ANON_ACCESS_TOKEN_STORAGE_KEY)
}

// Creates a new anonymous session, or continues the existing one, optionally
// updating its metadata. Metadata values must be strings — confirmed live
// against Auth0 ("data/metadata/cart must be string").
//
// Deliberately omits credentials on this call — per
// https://auth0.com/docs/manage-users/sessions/anonymous-sessions#transfer-anonymous-sessions-data-to-user%E2%80%99s-metadata,
// the doc's own sequence diagram shows POST /anonymous/token with no cookie
// attached, and only the later POST /authorize carries
// "Cookie: auth0_anon=...". Continuity across these calls is carried by
// session_token (an app-managed value, not a cookie) instead — sending
// Auth0's own-domain cookie back to this endpoint alongside session_token
// was the actual cause of "metadata cannot be provided when session_token is
// present": the cookie is itself a competing continuation signal.
export async function syncAnonymousSession(metadata?: Record<string, string>): Promise<void> {
  const domain = getDomain()
  const clientId = getClientId()
  if (!domain || !clientId) return

  const body: Record<string, unknown> = {
    client_id: clientId,
    audience: getAudience() || undefined,
    scope: ANON_SESSION_SCOPE,
  }
  if (metadata) body.metadata = metadata
  const existingToken = getStoredAnonymousSessionToken()
  if (existingToken) body.session_token = existingToken

  try {
    const res = await fetch(`https://${domain}/anonymous/token`, {
      method: "POST",
      credentials: "omit",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    if (!res.ok) return
    const data = (await res.json()) as { session_token?: string; access_token?: string }
    if (data.session_token) {
      window.localStorage.setItem(ANON_SESSION_STORAGE_KEY, data.session_token)
    }
    if (data.access_token) {
      window.localStorage.setItem(ANON_ACCESS_TOKEN_STORAGE_KEY, data.access_token)
    }
  } catch {
    // Best-effort — personalization metadata, not required for the cart to work.
  }
}

// Call once the user has an authenticated session, to close out the
// anonymous session that preceded it (Auth0 doesn't auto-invalidate it).
export async function endAnonymousSession(): Promise<void> {
  const domain = getDomain()
  const clientId = getClientId()
  const token = getStoredAnonymousSessionToken()
  if (!domain || !clientId || !token) return

  try {
    await fetch(`https://${domain}/anonymous/logout`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_id: clientId, session_token: token }),
    })
  } catch {
    // Best-effort cleanup.
  } finally {
    clearAnonymousSessionToken()
  }
}
