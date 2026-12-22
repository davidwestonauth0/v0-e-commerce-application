// Browser-side anonymous session helpers — SDK migration version.
//
// @auth0/nextjs-auth0 ≥4.33.0 natively manages anonymous session cookies and
// auto-mints/attaches anon_transfer_token on every startInteractiveLogin call
// (lib/auth0.ts: anonymousSession.enabled). This file no longer needs to call
// Auth0's /anonymous/token directly or manually thread transfer tickets into
// login URLs — it just calls our own /api/anon-session server route, which
// handles the Auth0 API calls server-side and writes the SDK-compatible
// encrypted cookie on our domain.
//
// withAnonTransferToken(url) is now a no-op (kept for callers that haven't
// been cleaned up yet — the SDK does the mint automatically).
// endAnonymousSession() calls the SDK's built-in logout route.

// Local-cache key — not the session token itself; just the metadata the app
// has pushed so far, kept client-side for browsing-interest deduplication and
// for the GuestSessionDebug widget to display.
const ANON_SESSION_METADATA_STORAGE_KEY = "auth0_anon_session_metadata"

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

// ── Local metadata cache (for dedup + debug display) ─────────────────────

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

function setStoredAnonymousSessionMetadata(metadata: Record<string, string>): void {
  if (typeof window === "undefined") return
  window.localStorage.setItem(ANON_SESSION_METADATA_STORAGE_KEY, JSON.stringify(metadata))
}

// ── Session sync ──────────────────────────────────────────────────────────

// Merges `patch` into the last-known metadata and POSTs to our server
// route, which calls Auth0's /anonymous/token and writes/updates the SDK-
// compatible auth0_anon cookie. The server handles the create-vs-update
// distinction and the full merge with whatever's in the cookie.
export function syncMergedMetadata(patch: Record<string, string>): void {
  if (typeof window !== "undefined" && window.location.pathname.startsWith("/checkout")) {
    return
  }
  void (async () => {
    const existing = getStoredAnonymousSessionMetadata() ?? {}
    const merged = { ...existing, ...patch }
    try {
      const res = await fetch("/api/anon-session", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ metadata: merged }),
      })
      if (res.ok) {
        const data = (await res.json()) as { metadata?: Record<string, string> }
        setStoredAnonymousSessionMetadata(data.metadata ?? merged)
        notifyAnonymousSessionChange()
      }
    } catch {
      // Best-effort — personalization metadata, not required for the cart to work.
    }
  })()
}

// Legacy export — preserved for callers that have not been updated.
export function syncAnonymousSession(metadata?: Record<string, string>): void {
  if (metadata) syncMergedMetadata(metadata)
}

// ── Session cleanup ───────────────────────────────────────────────────────

export async function endAnonymousSession(): Promise<void> {
  if (typeof window === "undefined") return
  if (window.location.pathname.startsWith("/checkout")) return
  if (!window.localStorage.getItem(ANON_SESSION_METADATA_STORAGE_KEY)) return
  try {
    await fetch("/auth/anonymous-session/logout", { method: "POST" })
    window.localStorage.removeItem(ANON_SESSION_METADATA_STORAGE_KEY)
    notifyAnonymousSessionChange()
  } catch {
    // Best-effort.
  }
}

// ── Transfer token ────────────────────────────────────────────────────────

// No-op: the SDK auto-mints and attaches anon_transfer_token server-side
// inside startInteractiveLogin whenever anonymousSession.enabled is true.
// Callers can safely continue passing through withAnonTransferToken; they
// just get the original URL back unchanged, which is the correct behavior.
export async function withAnonTransferToken(url: string): Promise<string> {
  return url
}

// Stub — previously read from localStorage; now the cookie is httpOnly/server-
// side. Kept as a stub so callers that haven't been updated still compile.
export function getStoredAnonymousSessionToken(): string | null {
  return null
}

export function getStoredAnonymousAccessToken(): string | null {
  return null
}

export function getLastAnonymousSessionError(): { status: number; body: unknown } | null {
  return null
}

// ── Browsing-interest capture ─────────────────────────────────────────────

export type SignupStatus = never // unused — kept to avoid breaking the type export

export interface BrowsingInterest {
  type: "category"
  value: string
  label: string
}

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

// Reads the interests array from the local metadata cache.
export function getStoredBrowsingInterests(): BrowsingInterest[] {
  return parseInterests(getStoredAnonymousSessionMetadata()?.interests)
}

// Accumulates distinct categories the guest has browsed. Dedupes against
// the local metadata cache (updated after each successful server round-trip),
// so a category already sent won't fire another sync.
export function recordBrowsingInterest(interest: BrowsingInterest): void {
  const existing = getStoredBrowsingInterests()
  if (existing.some((i) => i.value === interest.value)) return
  const updated = [...existing, interest].slice(-MAX_INTERESTS)
  syncMergedMetadata({ interests: JSON.stringify(updated) })
}
