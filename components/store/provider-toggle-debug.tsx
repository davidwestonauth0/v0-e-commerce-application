"use client"

import { useEffect, useState } from "react"

// Lets a demo flip the tenant's custom email/phone provider on or off via
// the Management API (/api/debug/providers → lib/auth0-management.ts), to
// show what passwordless OTP delivery looks like when it's unavailable
// (fallback UI, error states) without touching real credentials — just the
// enabled/disabled flag on whatever provider is already configured.
//
// Independent of auth state (unlike GuestSessionDebug/AuthenticatedSessionDebug,
// which are mutually exclusive on isAuthenticated) — tenant branding config
// isn't scoped to a session — so it gets its own corner. Hidden entirely
// unless NEXT_PUBLIC_SHOW_DEBUG_WIDGETS is unset or "true", AND the backing
// route additionally refuses to run in production regardless of that flag
// (see app/api/debug/providers/route.ts) since this mutates shared tenant
// state, not just reads it.
const SHOW_DEBUG_WIDGETS = process.env.NEXT_PUBLIC_SHOW_DEBUG_WIDGETS !== "false"

interface EmailProviderStatus {
  configured: boolean
  name?: string
  enabled?: boolean
}

interface PhoneProviderStatus {
  configured: boolean
  id?: string
  name?: string
  disabled?: boolean
}

type MfaPolicy = "always" | "never"

interface ProvidersSnapshot {
  email: { status: EmailProviderStatus | null; error: string | null }
  phone: { status: PhoneProviderStatus | null; error: string | null }
  mfaPolicy: { status: MfaPolicy | null; error: string | null }
}

export function ProviderToggleDebug() {
  const [open, setOpen] = useState(false)
  const [snapshot, setSnapshot] = useState<ProvidersSnapshot | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/debug/providers")
      const data = await res.json()
      if (!res.ok) {
        setError(data?.error ?? `Failed to load (${res.status})`)
        setSnapshot(null)
        return
      }
      setSnapshot(data as ProvidersSnapshot)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load")
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    if (!SHOW_DEBUG_WIDGETS || !open) return
    void load()
    // Only loads when opened — this hits the Management API, no reason to
    // fire it on every page mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  if (!SHOW_DEBUG_WIDGETS) return null

  async function toggleEmail(enabled: boolean) {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/debug/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: "email", enabled }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data?.error ?? `Failed to update (${res.status})`)
        return
      }
      setSnapshot(data as ProvidersSnapshot)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update")
    } finally {
      setLoading(false)
    }
  }

  async function togglePhone(enabled: boolean) {
    const providerId = snapshot?.phone.status?.id
    if (!providerId) return
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/debug/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: "phone", enabled, providerId }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data?.error ?? `Failed to update (${res.status})`)
        return
      }
      setSnapshot(data as ProvidersSnapshot)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update")
    } finally {
      setLoading(false)
    }
  }

  async function setMfaPolicy(policy: MfaPolicy) {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/debug/providers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ target: "mfaPolicy", policy }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data?.error ?? `Failed to update (${res.status})`)
        return
      }
      setSnapshot(data as ProvidersSnapshot)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update")
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="fixed bottom-6 right-48 z-50 font-mono text-xs">
      {open ? (
        <div className="w-72 rounded-lg border border-violet-300 bg-violet-50 p-3 shadow-lg text-violet-950">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-semibold">Providers (debug)</span>
            <button type="button" onClick={() => setOpen(false)} className="text-violet-700 hover:text-violet-950">
              ✕
            </button>
          </div>

          {error && <p className="mb-2 break-all text-red-700">{error}</p>}

          {!snapshot ? (
            <p className="text-violet-700">{loading ? "Loading…" : "No data"}</p>
          ) : (
            <div className="space-y-3">
              <div>
                <div className="flex items-center justify-between">
                  <span className="text-violet-700">Email provider</span>
                  {snapshot.email.error ? (
                    <span className="text-red-700">error</span>
                  ) : snapshot.email.status?.configured ? (
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => toggleEmail(!snapshot.email.status?.enabled)}
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                        snapshot.email.status.enabled
                          ? "bg-green-600 text-white hover:bg-green-700"
                          : "bg-zinc-400 text-white hover:bg-zinc-500"
                      } disabled:opacity-50`}
                    >
                      {snapshot.email.status.enabled ? "Enabled" : "Disabled"}
                    </button>
                  ) : (
                    <span className="text-violet-700">(none configured)</span>
                  )}
                </div>
                {snapshot.email.error && <p className="mt-1 break-all text-red-700">{snapshot.email.error}</p>}
                {snapshot.email.status?.name && (
                  <p className="mt-1 text-violet-700">name: {snapshot.email.status.name}</p>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <span className="text-violet-700">Phone provider</span>
                  {snapshot.phone.error ? (
                    <span className="text-red-700">error</span>
                  ) : snapshot.phone.status?.configured ? (
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => togglePhone(Boolean(snapshot.phone.status?.disabled))}
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                        !snapshot.phone.status.disabled
                          ? "bg-green-600 text-white hover:bg-green-700"
                          : "bg-zinc-400 text-white hover:bg-zinc-500"
                      } disabled:opacity-50`}
                    >
                      {!snapshot.phone.status.disabled ? "Enabled" : "Disabled"}
                    </button>
                  ) : (
                    <span className="text-violet-700">(none configured)</span>
                  )}
                </div>
                {snapshot.phone.error && <p className="mt-1 break-all text-red-700">{snapshot.phone.error}</p>}
                {snapshot.phone.status?.name && (
                  <p className="mt-1 text-violet-700">name: {snapshot.phone.status.name}</p>
                )}
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <span className="text-violet-700">MFA policy</span>
                  {snapshot.mfaPolicy.error ? (
                    <span className="text-red-700">error</span>
                  ) : snapshot.mfaPolicy.status ? (
                    <button
                      type="button"
                      disabled={loading}
                      onClick={() => setMfaPolicy(snapshot.mfaPolicy.status === "always" ? "never" : "always")}
                      className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                        snapshot.mfaPolicy.status === "always"
                          ? "bg-green-600 text-white hover:bg-green-700"
                          : "bg-zinc-400 text-white hover:bg-zinc-500"
                      } disabled:opacity-50`}
                    >
                      {snapshot.mfaPolicy.status === "always" ? "Always" : "Never"}
                    </button>
                  ) : (
                    <span className="text-violet-700">(unknown)</span>
                  )}
                </div>
                {snapshot.mfaPolicy.error && <p className="mt-1 break-all text-red-700">{snapshot.mfaPolicy.error}</p>}
              </div>

              <button
                type="button"
                onClick={load}
                disabled={loading}
                className="w-full rounded-md border border-violet-400 bg-violet-100 px-2 py-1 text-violet-950 hover:bg-violet-200 disabled:opacity-50"
              >
                {loading ? "Refreshing…" : "Refresh"}
              </button>
            </div>
          )}
        </div>
      ) : (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="rounded-full border border-violet-300 bg-violet-50 px-3 py-1.5 text-violet-950 shadow-lg hover:bg-violet-100"
        >
          📡 providers
        </button>
      )}
    </div>
  )
}
