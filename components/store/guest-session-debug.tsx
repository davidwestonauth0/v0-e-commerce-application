"use client"

import { useEffect, useState } from "react"
import { decodeJwt } from "jose"
import {
  getStoredAnonymousSessionToken,
  getStoredAnonymousAccessToken,
  getStoredAnonymousSessionMetadata,
  getLastAnonymousSessionError,
  endAnonymousSession,
  onAnonymousSessionChange,
} from "@/lib/anon-session-client"

// Visible-when-present widget for watching the Anonymous Sessions flow
// (lib/anon-session-client.ts) actually happen — session_token creation/
// renewal, the derived guest id, and the orders-scoped access token — without
// digging through localStorage/Network tab by hand. Decodes client-side only;
// both tokens are already in this browser's own localStorage, so this adds
// no new exposure (same reasoning as kiosk-app.tsx's decodeFirstName).
//
// Hidden entirely unless NEXT_PUBLIC_SHOW_DEBUG_WIDGETS is unset or "true" —
// set to "false" for a clean demo/screenshot without removing the component.
const SHOW_DEBUG_WIDGETS = process.env.NEXT_PUBLIC_SHOW_DEBUG_WIDGETS !== "false"

interface GuestSessionSnapshot {
  sessionToken: string | null
  accessToken: string | null
  guestId: string | null
  accessTokenExpiresAt: number | null
  metadata: Record<string, string> | null
  lastError: { status: number; body: unknown } | null
}

// Auth0's /anonymous/token session_token isn't documented as a JWT (it's
// described as an opaque continuation token) — guard the decode rather than
// assume, so a format change here just hides the jwt.io link instead of
// throwing.
function isJwt(value: string): boolean {
  try {
    decodeJwt(value)
    return true
  } catch {
    return false
  }
}

// jwt.io now expects the token in the URL fragment, not the query string —
// a bare ?token= redirects to #token= with a "use_hash" warning banner
// (confirmed live). The fragment never leaves the browser (no server logs,
// no Referer header), which is presumably why.
function jwtIoUrl(token: string): string {
  return `https://jwt.io/#token=${encodeURIComponent(token)}`
}

function readSnapshot(): GuestSessionSnapshot {
  const sessionToken = getStoredAnonymousSessionToken()
  const accessToken = getStoredAnonymousAccessToken()
  const metadata = getStoredAnonymousSessionMetadata()

  let guestId: string | null = null
  let accessTokenExpiresAt: number | null = null
  if (accessToken) {
    try {
      const claims = decodeJwt(accessToken) as { sub?: string; exp?: number }
      guestId = claims.sub ?? null
      accessTokenExpiresAt = claims.exp ?? null
    } catch {
      // Not decodable — leave fields null rather than throwing.
    }
  }

  return { sessionToken, accessToken, guestId, accessTokenExpiresAt, metadata, lastError: getLastAnonymousSessionError() }
}

function truncate(value: string, length = 24): string {
  return value.length > length ? `${value.slice(0, length)}…` : value
}

export function GuestSessionDebug({ isAuthenticated }: { isAuthenticated: boolean }) {
  const [open, setOpen] = useState(false)
  const [snapshot, setSnapshot] = useState<GuestSessionSnapshot | null>(null)

  useEffect(() => {
    setSnapshot(readSnapshot())
    return onAnonymousSessionChange(() => setSnapshot(readSnapshot()))
  }, [])

  if (!SHOW_DEBUG_WIDGETS) return null
  // A guest session is only relevant pre-login — once signed in, it's been
  // (or is about to be) torn down by AnonymousSessionCleanup.
  if (isAuthenticated) return null
  // Still show the widget on a failed CREATE call (no session_token yet,
  // but a real error to surface) — only hide when there's genuinely
  // nothing to say.
  if (!snapshot?.sessionToken && !snapshot?.lastError) return null

  return (
    <div className="fixed bottom-6 left-6 z-50 font-mono text-xs">
      {open ? (
        <div className="w-80 rounded-lg border border-amber-300 bg-amber-50 p-3 shadow-lg text-amber-950">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-semibold">Guest session (debug)</span>
            <button type="button" onClick={() => setOpen(false)} className="text-amber-700 hover:text-amber-950">
              ✕
            </button>
          </div>
          <dl className="space-y-1.5">
            <div>
              <dt className="text-amber-700">guest id (sub)</dt>
              <dd className="break-all">{snapshot.guestId ?? "(no access token yet)"}</dd>
            </div>
            {snapshot.sessionToken && (
              <div>
                <dt className="text-amber-700">session_token</dt>
                <dd className="break-all">
                  {truncate(snapshot.sessionToken, 48)}
                  {isJwt(snapshot.sessionToken) && (
                    <a
                      href={jwtIoUrl(snapshot.sessionToken)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="ml-2 underline hover:text-amber-700"
                    >
                      jwt.io ↗
                    </a>
                  )}
                </dd>
              </div>
            )}
            <div>
              <dt className="text-amber-700">access_token</dt>
              <dd className="break-all">
                {snapshot.accessToken ? (
                  <>
                    {truncate(snapshot.accessToken, 48)}
                    {isJwt(snapshot.accessToken) && (
                      <a
                        href={jwtIoUrl(snapshot.accessToken)}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="ml-2 underline hover:text-amber-700"
                      >
                        jwt.io ↗
                      </a>
                    )}
                  </>
                ) : (
                  "(none)"
                )}
              </dd>
            </div>
            {snapshot.accessTokenExpiresAt && (
              <div>
                <dt className="text-amber-700">access_token expires</dt>
                <dd>{new Date(snapshot.accessTokenExpiresAt * 1000).toLocaleTimeString()}</dd>
              </div>
            )}
            {snapshot.metadata && (
              <div>
                <dt className="text-amber-700">metadata sent (at creation)</dt>
                <dd>
                  <pre className="mt-1 overflow-x-auto rounded bg-amber-950 p-2 text-amber-50">
                    {JSON.stringify(snapshot.metadata, null, 2)}
                  </pre>
                </dd>
              </div>
            )}
            {snapshot.lastError && (
              <div>
                <dt className="text-red-700">last /anonymous/token error</dt>
                <dd>
                  <pre className="mt-1 overflow-x-auto rounded bg-red-950 p-2 text-red-50">
                    {JSON.stringify(
                      { status: snapshot.lastError.status, response: snapshot.lastError.body },
                      null,
                      2,
                    )}
                  </pre>
                </dd>
              </div>
            )}
          </dl>
          <button
            type="button"
            onClick={async () => {
              await endAnonymousSession()
              setSnapshot(readSnapshot())
            }}
            className="mt-3 w-full rounded-md border border-amber-400 bg-amber-100 px-2 py-1 text-amber-950 hover:bg-amber-200"
          >
            Clear guest session
          </button>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1.5 text-amber-950 shadow-lg hover:bg-amber-100"
        >
          {snapshot?.lastError ? "⚠️ guest session" : "🕵️ guest session"}
        </button>
      )}
    </div>
  )
}
