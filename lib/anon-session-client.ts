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
// The full metadata object last successfully sent (create OR renewal) —
// doubles as debug visibility (GuestSessionDebug) and as the base every new
// partial contribution is merged onto, via syncMergedMetadata below.
const ANON_SESSION_METADATA_STORAGE_KEY = "auth0_anon_session_metadata"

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

// Fired whenever the stored session/access token changes (created, renewed,
// or cleared) — storage events don't fire within the same tab that made the
// write, so callers that want to react live (e.g. GuestSessionDebug) need
// this instead of polling localStorage.
const ANON_SESSION_CHANGE_EVENT = "maison:anon-session-change"

function notifyAnonymousSessionChange(): void {
  if (typeof window === "undefined") return
  window.dispatchEvent(new Event(ANON_SESSION_CHANGE_EVENT))
}

export function onAnonymousSessionChange(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {}
  window.addEventListener(ANON_SESSION_CHANGE_EVENT, callback)
  return () => window.removeEventListener(ANON_SESSION_CHANGE_EVENT, callback)
}

// Debug-only: the most recent /anonymous/token failure, so GuestSessionDebug
// can surface *why* a 400 happened without opening devtools. Module-level,
// not persisted — only relevant for the current page load.
let lastAnonymousSessionError: { status: number; body: unknown } | null = null

export function getLastAnonymousSessionError(): { status: number; body: unknown } | null {
  return lastAnonymousSessionError
}

export function getStoredAnonymousSessionToken(): string | null {
  if (typeof window === "undefined") return null
  return window.localStorage.getItem(ANON_SESSION_STORAGE_KEY)
}

export function clearAnonymousSessionToken(): void {
  if (typeof window === "undefined") return
  window.localStorage.removeItem(ANON_SESSION_STORAGE_KEY)
  window.localStorage.removeItem(ANON_ACCESS_TOKEN_STORAGE_KEY)
  window.localStorage.removeItem(ANON_SESSION_METADATA_STORAGE_KEY)
  notifyAnonymousSessionChange()
}

// Debug-only: the metadata object sent on the create call, if any — see
// ANON_SESSION_METADATA_STORAGE_KEY.
export function getStoredAnonymousSessionMetadata(): Record<string, string> | null {
  if (typeof window === "undefined") return null
  const raw = window.localStorage.getItem(ANON_SESSION_METADATA_STORAGE_KEY)
  if (!raw) return null
  try {
    return JSON.parse(raw) as Record<string, string>
  } catch {
    return null
  }
}

// The orders-scoped access token for the current anonymous session, if any
// (requires NEXT_PUBLIC_ORDERS_AUDIENCE to be set). Short-lived — callers
// should treat a missing/expired token as "call syncAnonymousSession again".
export function getStoredAnonymousAccessToken(): string | null {
  if (typeof window === "undefined") return null
  return window.localStorage.getItem(ANON_ACCESS_TOKEN_STORAGE_KEY)
}

// Serializes every call that touches /anonymous/token — syncAnonymousSession
// AND mintAnonymousTransferToken below both go through this — so a second
// call's existingToken/session_token read always happens after the first
// call's response (and localStorage write) has fully landed. Auth0 rotates
// session_token on every successful call; without this, two calls fired
// close together (e.g. the cart's debounced renewal still in flight when
// checkout's "verify email" mints a transfer token) can race on the SAME
// stale session_token — one succeeds and rotates it, the other then either
// 400s on the now-invalid token or (if it started with no local token at
// all) both try to create a session, one succeeding and setting Auth0's
// cookie, tripping "metadata cannot be provided when session_token is
// present" on the other's technically-correct, session_token-less body.
let pendingAnonSessionCall: Promise<unknown> = Promise.resolve()

function serializeAnonSessionCall<T>(call: () => Promise<T>): Promise<T> {
  const result = pendingAnonSessionCall.then(call, call)
  pendingAnonSessionCall = result.then(
    () => undefined,
    () => undefined,
  )
  return result
}

export function syncAnonymousSession(metadata?: Record<string, string>): Promise<void> {
  return serializeAnonSessionCall(() => doSyncAnonymousSession(metadata))
}

// Creates a new anonymous session (with metadata, if given), or renews the
// existing one. Metadata values must be strings — confirmed live against
// Auth0 ("data/metadata/cart must be string").
//
// Metadata CAN now be updated on an existing session, not just at creation —
// re-confirmed live on 2026-11-03: a renewal body carrying `metadata`
// alongside `session_token` used to 400 with "metadata cannot be provided
// when session_token is present"; that rejection is gone, renewal + metadata
// now returns 200. Audience/scope remain creation-only in how THIS app uses
// them (unchanged here) — they're baked into the session at creation and
// implicitly reused on every renewal, so there's no need to resend them.
// Since it's unknown whether Auth0 merges or replaces metadata on a
// renewal, every caller here sends the FULL known metadata object (see
// syncMergedMetadata below), not a partial patch — correct either way.
async function doSyncAnonymousSession(metadata?: Record<string, string>): Promise<void> {
  const domain = getDomain()
  const clientId = getClientId()
  if (!domain || !clientId) return

  const existingToken = getStoredAnonymousSessionToken()
  const body: Record<string, unknown> = existingToken
    ? { client_id: clientId, session_token: existingToken, ...(metadata ? { metadata } : {}) }
    : {
        client_id: clientId,
        audience: getAudience() || undefined,
        scope: ANON_SESSION_SCOPE,
        ...(metadata ? { metadata } : {}),
      }

  try {
    // Only send Auth0's own-domain cookie on a renewal (we already have a
    // local session_token). On a create call, explicitly omit it — a
    // leftover cookie from an earlier session (e.g. one whose localStorage
    // token got cleared without a matching /anonymous/logout, common during
    // repeat testing) is itself a continuation signal Auth0 honors even
    // though our body correctly has no session_token, tripping "metadata
    // cannot be provided when session_token is present" on what we know is
    // a genuinely fresh session.
    const res = await fetch(`https://${domain}/anonymous/token`, {
      method: "POST",
      credentials: existingToken ? "include" : "omit",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
    if (!res.ok) {
      lastAnonymousSessionError = { status: res.status, body: await res.json().catch(() => null) }
      notifyAnonymousSessionChange()
      return
    }
    lastAnonymousSessionError = null
    const data = (await res.json()) as { session_token?: string; access_token?: string }
    if (data.session_token) {
      window.localStorage.setItem(ANON_SESSION_STORAGE_KEY, data.session_token)
    }
    if (data.access_token) {
      window.localStorage.setItem(ANON_ACCESS_TOKEN_STORAGE_KEY, data.access_token)
    }
    // Record what was actually sent on a successful call (debug display
    // only) — also doubles as "the full metadata object this client last
    // successfully synced", read back by syncMergedMetadata below so a new
    // partial contribution never clobbers an earlier one.
    if (metadata) {
      window.localStorage.setItem(ANON_SESSION_METADATA_STORAGE_KEY, JSON.stringify(metadata))
    }
    notifyAnonymousSessionChange()
  } catch (err) {
    lastAnonymousSessionError = { status: 0, body: err instanceof Error ? err.message : String(err) }
    notifyAnonymousSessionChange()
    // Best-effort — personalization metadata, not required for the cart to work.
  }
}

// Merges `patch` into whatever metadata this client last successfully sent
// (ANON_SESSION_METADATA_STORAGE_KEY) and syncs the FULL merged object, not
// just `patch` — see doSyncAnonymousSession's comment on why: a renewal's
// metadata might replace rather than merge server-side, so every call site
// (browsing interest, cart) must always carry the complete known state
// forward, never just its own slice.
export function syncMergedMetadata(patch: Record<string, string>): void {
  void syncAnonymousSession({ ...(getStoredAnonymousSessionMetadata() ?? {}), ...patch })
}

// Browsing-interest capture — a shop/category or product-detail page visit,
// recorded at the CATEGORY level (not the specific product_id — a
// product's own category is the durable, reusable personalization signal;
// which single product a guest viewed once is far less useful on its own,
// and is already captured anyway if they add it to cart). Recorded as
// anonymous session metadata so it survives into event.anonymous_session on
// signup (post-login-anonymous-session.js reads it from there onto the new
// user's app_metadata).
export interface BrowsingInterest {
  type: "category"
  value: string
  label: string
}

// Accumulates every DISTINCT category the guest has browsed, not just the
// latest one — re-confirmed live (2026-11-03) that metadata updates on an
// existing session's renewal are now accepted, so this can grow across the
// session instead of being a single write-once value. Auth0's anonymous
// session metadata only accepts string values (confirmed live: "data/
// metadata/cart must be string"), so the array is JSON-encoded under one
// "interests" key, same pattern cart-context.tsx used for the cart before
// that became cart_id. Capped at MAX_INTERESTS, dropping the oldest, so an
// unusually long browsing session can't grow the metadata value without
// bound.
const MAX_INTERESTS = 10

function parseInterests(raw: string | undefined): BrowsingInterest[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? (parsed as BrowsingInterest[]) : []
  } catch {
    return []
  }
}

export function getStoredBrowsingInterests(): BrowsingInterest[] {
  return parseInterests(getStoredAnonymousSessionMetadata()?.interests)
}

export function recordBrowsingInterest(interest: BrowsingInterest): void {
  const existing = getStoredBrowsingInterests()
  if (existing.some((i) => i.value === interest.value)) return
  const updated = [...existing, interest].slice(-MAX_INTERESTS)
  syncMergedMetadata({ interests: JSON.stringify(updated) })
}

// Mints a short-lived, single-use anon_transfer_token for the stored guest
// session, to be passed as the ?anon_transfer_token=... query param on an
// /authorize (i.e. /auth/login) redirect — this is the actual, documented
// linking mechanism (https://auth0.com/docs/manage-users/sessions/anonymous-sessions,
// "Transfer a session through a transfer ticket"), explicit and cookieless,
// not something that happens implicitly via the auth0_anon cookie. Returns
// null if there's no guest session to transfer, or the mint call fails —
// callers should treat that as "proceed without linking" rather than block
// the login.
export function mintAnonymousTransferToken(): Promise<string | null> {
  return serializeAnonSessionCall(doMintAnonymousTransferToken)
}

async function doMintAnonymousTransferToken(): Promise<string | null> {
  const domain = getDomain()
  const clientId = getClientId()
  const sessionToken = getStoredAnonymousSessionToken()
  if (!domain || !clientId || !sessionToken) return null

  try {
    const res = await fetch(`https://${domain}/anonymous/token`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: clientId,
        session_token: sessionToken,
        audience: "urn:auth0:anon_transfer",
      }),
    })
    if (!res.ok) {
      lastAnonymousSessionError = { status: res.status, body: await res.json().catch(() => null) }
      notifyAnonymousSessionChange()
      return null
    }
    const data = (await res.json()) as { anon_transfer_token?: string }
    return data.anon_transfer_token ?? null
  } catch (err) {
    lastAnonymousSessionError = { status: 0, body: err instanceof Error ? err.message : String(err) }
    notifyAnonymousSessionChange()
    return null
  }
}

// Appends ?anon_transfer_token=... to any URL that will send the browser to
// Auth0's /authorize — i.e. any /auth/login or /api/auth/*-session redirect.
// Every call site that navigates there (a plain "Sign in" link, the
// passkey/OTP checkout-signup completion redirect, buildSignupUrl, …) must
// go through this, since only the browser holds the guest's session_token;
// nothing server-side can mint or attach it. Best-effort: a guest with no
// anonymous session (or a failed mint) still gets the unmodified URL.
export async function withAnonTransferToken(url: string): Promise<string> {
  const token = await mintAnonymousTransferToken()
  if (!token) return url
  const absolute = new URL(url, window.location.origin)
  absolute.searchParams.set("anon_transfer_token", token)
  return absolute.pathname + "?" + absolute.searchParams.toString()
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
