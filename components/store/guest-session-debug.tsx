"use client"

import { useEffect, useState } from "react"
import { decodeJwt } from "jose"
import { endAnonymousSession, onAnonymousSessionChange } from "@/lib/anon-session-client"
import { TokenValue } from "@/components/store/debug-token-value"

// Visible-when-present widget for watching the anonymous session.
// After the migration to @auth0/nextjs-auth0's native anonymous session
// mechanism (lib/auth0.ts anonymousSession.enabled), the auth0_anon cookie is
// httpOnly/server-side, so we fetch session info from /api/debug/anonymous-session
// rather than reading it directly from browser storage.
//
// Hidden entirely unless NEXT_PUBLIC_SHOW_DEBUG_WIDGETS is unset or "true".
const SHOW_DEBUG_WIDGETS = process.env.NEXT_PUBLIC_SHOW_DEBUG_WIDGETS !== "false"

interface GuestSessionSnapshot {
  accessToken: string | null
  guestId: string | null
  accessTokenExpiresAt: number | null
  metadata: Record<string, unknown> | null
}

async function fetchSnapshot(): Promise<GuestSessionSnapshot | null> {
  try {
    const res = await fetch("/api/debug/anonymous-session")
    if (!res.ok) return null
    const data = await res.json() as { session?: { access_token?: string; metadata?: Record<string, unknown> } | null }
    if (!data.session) return null
    const { access_token, metadata } = data.session

    let guestId: string | null = null
    let accessTokenExpiresAt: number | null = null
    if (access_token) {
      try {
        const claims = decodeJwt(access_token) as { sub?: string; exp?: number }
        guestId = claims.sub ?? null
        accessTokenExpiresAt = claims.exp ?? null
      } catch {
        // Not decodable — leave null.
      }
    }
    return { accessToken: access_token ?? null, guestId, accessTokenExpiresAt, metadata: metadata ?? null }
  } catch {
    return null
  }
}

export function GuestSessionDebug({ isAuthenticated }: { isAuthenticated: boolean }) {
  const [open, setOpen] = useState(false)
  const [snapshot, setSnapshot] = useState<GuestSessionSnapshot | null>(null)
  const [loading, setLoading] = useState(false)

  async function load() {
    setLoading(true)
    setSnapshot(await fetchSnapshot())
    setLoading(false)
  }

  useEffect(() => {
    if (!SHOW_DEBUG_WIDGETS || isAuthenticated) return
    void load()
    return onAnonymousSessionChange(() => void load())
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated])

  if (!SHOW_DEBUG_WIDGETS) return null
  if (isAuthenticated) return null
  if (!snapshot && !loading) return null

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
          {!snapshot ? (
            <p className="text-amber-700">{loading ? "Loading…" : "No session"}</p>
          ) : (
            <dl className="space-y-1.5">
              <div>
                <dt className="text-amber-700">guest id (sub)</dt>
                <dd className="break-all">{snapshot.guestId ?? "(no access token)"}</dd>
              </div>
              <div>
                <dt className="text-amber-700">access_token</dt>
                <dd className="break-all">
                  {snapshot.accessToken ? (
                    <TokenValue token={snapshot.accessToken} linkClassName="hover:text-amber-700" />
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
                  <dt className="text-amber-700">metadata</dt>
                  <dd>
                    <pre className="mt-1 overflow-x-auto rounded bg-amber-950 p-2 text-amber-50">
                      {JSON.stringify(snapshot.metadata, null, 2)}
                    </pre>
                  </dd>
                </div>
              )}
            </dl>
          )}
          <button
            type="button"
            onClick={async () => {
              await endAnonymousSession()
              await load()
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
          🕵️ guest session
        </button>
      )}
    </div>
  )
}
