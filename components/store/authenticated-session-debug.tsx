"use client"

import { useEffect, useState } from "react"
import { TokenValue } from "@/components/store/debug-token-value"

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
  mrrtToken: string | null
  mrrtAudience: string | null
  mrrtError: string | null
}

interface TokenExchangeLogEntry {
  id: string
  label: string
  at: number
  audience?: string
  scope?: string
  subjectSub?: string
  accessToken?: string
  meta?: Record<string, string | number | boolean | undefined>
}

function TokenRow({ label, token }: { label: string; token: string | null }) {
  return (
    <div>
      <dt className="text-sky-700">{label}</dt>
      <dd className="break-all">
        {token ? <TokenValue token={token} linkClassName="hover:text-sky-700" /> : "(none)"}
      </dd>
    </div>
  )
}

export function AuthenticatedSessionDebug({ isAuthenticated }: { isAuthenticated: boolean }) {
  const [open, setOpen] = useState(false)
  const [snapshot, setSnapshot] = useState<AuthenticatedSessionSnapshot | null>(null)
  const [exchanges, setExchanges] = useState<TokenExchangeLogEntry[] | null>(null)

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

  useEffect(() => {
    // Read-only poll of the OBO exchange log (lib/debug-token-log.ts) — this
    // never triggers a fresh exchange itself, just picks up whatever the
    // real callers (agent tool calls, admin impersonation) already recorded.
    if (!SHOW_DEBUG_WIDGETS || !open) return
    let cancelled = false
    fetch("/api/debug/token-exchanges")
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (!cancelled) setExchanges((data?.entries ?? null) as TokenExchangeLogEntry[] | null)
      })
      .catch(() => {
        if (!cancelled) setExchanges(null)
      })
    return () => {
      cancelled = true
    }
  }, [open])

  if (!SHOW_DEBUG_WIDGETS) return null
  if (!isAuthenticated) return null
  if (!snapshot) return null

  return (
    <div className="fixed bottom-6 left-6 z-50 font-mono text-xs">
      {open ? (
        <div className="max-h-[80vh] w-80 overflow-y-auto rounded-lg border border-sky-300 bg-sky-50 p-3 shadow-lg text-sky-950">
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

          <div className="mt-3 border-t border-sky-200 pt-2">
            <p className="mb-1 font-semibold text-sky-800">MRRT (cross-audience exchange)</p>
            <dl className="space-y-1.5">
              {snapshot.mrrtAudience && (
                <div>
                  <dt className="text-sky-700">my-account audience</dt>
                  <dd className="break-all">{snapshot.mrrtAudience}</dd>
                </div>
              )}
              <TokenRow label="my-account access_token" token={snapshot.mrrtToken} />
              {snapshot.mrrtError && (
                <div>
                  <dt className="text-sky-700">mrrt error</dt>
                  <dd className="break-all text-red-700">{snapshot.mrrtError}</dd>
                </div>
              )}
            </dl>
          </div>

          <div className="mt-3 border-t border-sky-200 pt-2">
            <p className="mb-1 font-semibold text-sky-800">Recent OBO exchanges</p>
            {!exchanges ? (
              <p className="text-sky-700">Loading…</p>
            ) : exchanges.length === 0 ? (
              <p className="text-sky-700">(none recorded yet)</p>
            ) : (
              <div className="max-h-56 space-y-2 overflow-y-auto">
                {exchanges.map((entry) => (
                  <div key={entry.id} className="rounded border border-sky-200 bg-white/60 p-1.5">
                    <div className="flex items-center justify-between">
                      <span className="font-medium">{entry.label}</span>
                      <span className="text-sky-700">{new Date(entry.at).toLocaleTimeString()}</span>
                    </div>
                    {entry.subjectSub && <p className="break-all text-sky-700">subject: {entry.subjectSub}</p>}
                    {entry.audience && <p className="break-all text-sky-700">audience: {entry.audience}</p>}
                    {entry.scope && <p className="break-all text-sky-700">scope: {entry.scope}</p>}
                    {entry.accessToken ? (
                      <p className="break-all">
                        <TokenValue token={entry.accessToken} linkClassName="hover:text-sky-700" />
                      </p>
                    ) : entry.meta ? (
                      <p className="break-all text-sky-700">
                        {Object.entries(entry.meta)
                          .map(([k, v]) => `${k}: ${v}`)
                          .join(", ")}
                      </p>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
          </div>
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
