"use client"

import { useEffect, useState } from "react"

// Lets a demo flip which identifier attributes (email/phone/username) and
// authentication methods (password/passkey) are active on the database
// connection via the Management API (/api/debug/connection →
// lib/auth0-management.ts). Deliberately does NOT expose password
// complexity/policy — that's a separate concern and would overcrowd this
// widget.
//
// Same gating/placement convention as ProviderToggleDebug.
const SHOW_DEBUG_WIDGETS = process.env.NEXT_PUBLIC_SHOW_DEBUG_WIDGETS !== "false"

interface ConnectionConfigStatus {
  connectionId: string
  name: string
  authMethods: {
    passwordEnabled: boolean
    passkeyEnabled: boolean
  }
  attributes: {
    emailActive: boolean
    phoneActive: boolean
    usernameActive: boolean
  }
}

export function ConnectionConfigDebug() {
  const [open, setOpen] = useState(false)
  const [status, setStatus] = useState<ConnectionConfigStatus | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function load() {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/debug/connection")
      const data = await res.json()
      if (!res.ok || data.error) {
        setError(data?.error ?? `Failed to load (${res.status})`)
        setStatus(null)
        return
      }
      setStatus(data.status as ConnectionConfigStatus)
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

  async function post(body: Record<string, unknown>) {
    setLoading(true)
    setError(null)
    try {
      const res = await fetch("/api/debug/connection", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const data = await res.json()
      if (!res.ok || data.error) {
        setError(data?.error ?? `Failed to update (${res.status})`)
        return
      }
      setStatus(data.status as ConnectionConfigStatus)
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to update")
    } finally {
      setLoading(false)
    }
  }

  function toggleAuthMethod(method: "password" | "passkey", current: boolean) {
    void post({ target: "authMethod", method, enabled: !current })
  }

  function toggleAttribute(attribute: "email" | "phone_number" | "username", current: boolean) {
    void post({ target: "attribute", attribute, active: !current })
  }

  function Pill({ enabled, onClick }: { enabled: boolean; onClick: () => void }) {
    return (
      <button
        type="button"
        disabled={loading}
        onClick={onClick}
        className={`rounded-full px-2 py-0.5 text-xs font-medium ${
          enabled ? "bg-green-600 text-white hover:bg-green-700" : "bg-zinc-400 text-white hover:bg-zinc-500"
        } disabled:opacity-50`}
      >
        {enabled ? "Enabled" : "Disabled"}
      </button>
    )
  }

  return (
    <div className="fixed bottom-6 right-[21rem] z-50 font-mono text-xs">
      {open ? (
        <div className="w-72 rounded-lg border border-violet-300 bg-violet-50 p-3 shadow-lg text-violet-950">
          <div className="mb-2 flex items-center justify-between">
            <span className="font-semibold">Connection (debug)</span>
            <button type="button" onClick={() => setOpen(false)} className="text-violet-700 hover:text-violet-950">
              ✕
            </button>
          </div>

          {error && <p className="mb-2 break-all text-red-700">{error}</p>}

          {!status ? (
            <p className="text-violet-700">{loading ? "Loading…" : "No data"}</p>
          ) : (
            <div className="space-y-3">
              <p className="text-violet-700">conn: {status.name}</p>

              <div>
                <p className="mb-1 text-violet-700">Auth methods</p>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span>Password</span>
                    <Pill
                      enabled={status.authMethods.passwordEnabled}
                      onClick={() => toggleAuthMethod("password", status.authMethods.passwordEnabled)}
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Passkey</span>
                    <Pill
                      enabled={status.authMethods.passkeyEnabled}
                      onClick={() => toggleAuthMethod("passkey", status.authMethods.passkeyEnabled)}
                    />
                  </div>
                </div>
              </div>

              <div>
                <p className="mb-1 text-violet-700">Identifier attributes</p>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span>Email</span>
                    <Pill
                      enabled={status.attributes.emailActive}
                      onClick={() => toggleAttribute("email", status.attributes.emailActive)}
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Phone</span>
                    <Pill
                      enabled={status.attributes.phoneActive}
                      onClick={() => toggleAttribute("phone_number", status.attributes.phoneActive)}
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Username</span>
                    <Pill
                      enabled={status.attributes.usernameActive}
                      onClick={() => toggleAttribute("username", status.attributes.usernameActive)}
                    />
                  </div>
                </div>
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
          🔌 connection
        </button>
      )}
    </div>
  )
}
