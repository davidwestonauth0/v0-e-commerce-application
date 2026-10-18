"use client"

import { useEffect, useState } from "react"
import { decodeJwt } from "jose"

// Authenticated-user counterpart to GuestSessionDebug — same jwt.io-link +
// expand/collapse pattern, but for a real Auth0 login session rather than
// an anonymous one. Fetches from /api/debug/authenticated-session (the only
// place this app returns raw tokens over the wire) rather than reading
// localStorage, since session tokens here live server-side in the SDK's
// session store, not the browser.
//
// Hidden entirely unless NEXT_PUBLIC_SHOW_DEBUG_WIDGETS is unset or "true" —
// set to "false" for a clean demo/screenshot without removing the component.
const SHOW_DEBUG_WIDGETS = process.env.NEXT_PUBLIC_SHOW_DEBUG_WIDGETS !== "false"

interface AuthenticatedSessionSnapshot {
  sub: string | null
  email: string | null
  idToken: string | null
  accessToken: string | null
  accessTokenError: string | null
  scope: string | null
  audience: string | null
  expiresAt: number | null
}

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

function truncate(value: string, length = 24): string {
  return value.length > length ? `${value.slice(0, length)}…` : value
}

function TokenRow({ label, token }: { label: string; token: string | null }) {
  return (
    <div>
      <dt className="text-sky-700">{label}</dt>
      <dd className="break-all">
        {token ? (
          <>
            {truncate(token, 48)}
            {isJwt(token) && (
              <a
                href={jwtIoUrl(token)}
                target="_blank"
                rel="noopener noreferrer"
                className="ml-2 underline hover:text-sky-700"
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
  )
}

export function AuthenticatedSessionDebug({ isAuthenticated }: { isAuthenticated: boolean }) {
  const [open, setOpen] = useState(false)
  const [snapshot, setSnapshot] = useState<AuthenticatedSessionSnapshot | null>(null)

  useEffect(() => {
    if (!SHOW_DEBUG_WIDGETS || !isAuthenticated) {
      setSnapshot(null)
      return
    }
    let cancelled = false
    fetch("/api/debug/authenticated-session")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled) setSnapshot((data?.session ?? null) as AuthenticatedSessionSnapshot | null)
      })
      .catch(() => {
        if (!cancelled) setSnapshot(null)
      })
    return () => {
      cancelled = true
    }
  }, [isAuthenticated])

  if (!SHOW_DEBUG_WIDGETS) return null
  if (!isAuthenticated) return null
  if (!snapshot) return null

  return (
    <div className="fixed bottom-6 left-6 z-50 font-mono text-xs">
      {open ? (
        <div className="w-80 rounded-lg border border-sky-300 bg-sky-50 p-3 shadow-lg text-sky-950">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-semibold">Authenticated session (debug)</span>
            <button type="button" onClick={() => setOpen(false)} className="text-sky-700 hover:text-sky-950">
              ✕
            </button>
          </div>
          <dl className="space-y-1.5">
            <div>
              <dt className="text-sky-700">user (sub)</dt>
              <dd className="break-all">{snapshot.sub ?? "(unknown)"}</dd>
            </div>
            {snapshot.email && (
              <div>
                <dt className="text-sky-700">email</dt>
                <dd className="break-all">{snapshot.email}</dd>
              </div>
            )}
            <TokenRow label="id_token" token={snapshot.idToken} />
            <TokenRow label="access_token" token={snapshot.accessToken} />
            {snapshot.accessTokenError && (
              <div>
                <dt className="text-sky-700">access_token error</dt>
                <dd className="break-all text-red-700">{snapshot.accessTokenError}</dd>
              </div>
            )}
            {snapshot.scope && (
              <div>
                <dt className="text-sky-700">scope</dt>
                <dd className="break-all">{snapshot.scope}</dd>
              </div>
            )}
            {snapshot.audience && (
              <div>
                <dt className="text-sky-700">audience</dt>
                <dd className="break-all">{snapshot.audience}</dd>
              </div>
            )}
            {snapshot.expiresAt && (
              <div>
                <dt className="text-sky-700">access_token expires</dt>
                <dd>{new Date(snapshot.expiresAt * 1000).toLocaleTimeString()}</dd>
              </div>
            )}
          </dl>
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="rounded-full border border-sky-300 bg-sky-50 px-3 py-1.5 text-sky-950 shadow-lg hover:bg-sky-100"
        >
          🔐 session
        </button>
      )}
    </div>
  )
}
