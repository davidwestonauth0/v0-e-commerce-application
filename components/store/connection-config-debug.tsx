"use client"

import { useEffect, useState } from "react"

// Lets a demo flip the database connection's authentication methods
// (password/passkey/email OTP/phone OTP) and identifier-attribute config
// (email/phone/username — active, verification method, signup requirement)
// via the Management API (/api/debug/connection → lib/auth0-management.ts).
// Deliberately does NOT expose password complexity/policy — that's a
// separate concern and would overcrowd this widget.
//
// Same gating/placement convention as ProviderToggleDebug.
const SHOW_DEBUG_WIDGETS = process.env.NEXT_PUBLIC_SHOW_DEBUG_WIDGETS !== "false"

type SignupStatus = "required" | "optional" | "inactive"

interface ConnectionConfigStatus {
  connectionId: string
  name: string
  authMethods: {
    passwordEnabled: boolean
    passkeyEnabled: boolean
    emailOtpEnabled: boolean
    phoneOtpEnabled: boolean
  }
  attributes: {
    email: {
      identifierActive: boolean
      defaultMethod: "password" | "email_otp"
      verificationMethod: "link" | "otp"
      signupStatus: SignupStatus
      signupVerificationActive: boolean
      profileRequired: boolean
    }
    phoneNumber: {
      identifierActive: boolean
      defaultMethod: "password" | "phone_otp"
      signupStatus: SignupStatus
      signupVerificationActive: boolean
      profileRequired: boolean
    }
    username: {
      identifierActive: boolean
      signupStatus: SignupStatus
      profileRequired: boolean
    }
  }
}

// Auth0's wire value for "off" is "inactive" — this list maps the display
// label to the actual value sent to the API.
const SIGNUP_STATUS_OPTIONS: { value: SignupStatus; label: string }[] = [
  { value: "inactive", label: "Off" },
  { value: "optional", label: "Optional" },
  { value: "required", label: "Required" },
]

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
        {enabled ? "On" : "Off"}
      </button>
    )
  }

  function Select<T extends string>({
    value,
    options,
    onChange,
  }: {
    value: T
    options: { value: T; label: string }[]
    onChange: (value: T) => void
  }) {
    return (
      <select
        disabled={loading}
        value={value}
        onChange={(e) => onChange(e.target.value as T)}
        className="rounded border border-violet-300 bg-white px-1 py-0.5 text-violet-950 disabled:opacity-50"
      >
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    )
  }

  return (
    <div className="fixed bottom-6 right-[21rem] z-50 font-mono text-xs">
      {open ? (
        <div className="max-h-[80vh] w-80 overflow-y-auto rounded-lg border border-violet-300 bg-violet-50 p-3 shadow-lg text-violet-950">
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
            <div className="space-y-4">
              <p className="text-violet-700">conn: {status.name}</p>

              <div>
                <p className="mb-1 font-semibold text-violet-800">Authentication methods</p>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span>Password</span>
                    <Pill
                      enabled={status.authMethods.passwordEnabled}
                      onClick={() => post({ target: "authMethod", method: "password", enabled: !status.authMethods.passwordEnabled })}
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Passkey</span>
                    <Pill
                      enabled={status.authMethods.passkeyEnabled}
                      onClick={() => post({ target: "authMethod", method: "passkey", enabled: !status.authMethods.passkeyEnabled })}
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Email OTP</span>
                    <Pill
                      enabled={status.authMethods.emailOtpEnabled}
                      onClick={() => post({ target: "authMethod", method: "email_otp", enabled: !status.authMethods.emailOtpEnabled })}
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Phone OTP</span>
                    <Pill
                      enabled={status.authMethods.phoneOtpEnabled}
                      onClick={() => post({ target: "authMethod", method: "phone_otp", enabled: !status.authMethods.phoneOtpEnabled })}
                    />
                  </div>
                </div>
              </div>

              <div>
                <p className="mb-1 font-semibold text-violet-800">Email attribute</p>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span>Use as identifier</span>
                    <Pill
                      enabled={status.attributes.email.identifierActive}
                      onClick={() =>
                        post({ target: "identifierActive", attribute: "email", active: !status.attributes.email.identifierActive })
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Default auth method</span>
                    <Select
                      value={status.attributes.email.defaultMethod}
                      options={[
                        { value: "password", label: "Password" },
                        { value: "email_otp", label: "Email OTP" },
                      ]}
                      onChange={(v) => post({ target: "emailDefaultMethod", defaultMethod: v })}
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Verification method</span>
                    <Select
                      value={status.attributes.email.verificationMethod}
                      options={[
                        { value: "link", label: "Link" },
                        { value: "otp", label: "OTP" },
                      ]}
                      onChange={(v) => post({ target: "emailVerificationMethod", verificationMethod: v })}
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Allow signup</span>
                    <Select
                      value={status.attributes.email.signupStatus}
                      options={SIGNUP_STATUS_OPTIONS}
                      onChange={(v) => post({ target: "signupStatus", attribute: "email", status: v })}
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Verify on signup</span>
                    <Pill
                      enabled={status.attributes.email.signupVerificationActive}
                      onClick={() =>
                        post({
                          target: "signupVerificationActive",
                          attribute: "email",
                          active: !status.attributes.email.signupVerificationActive,
                        })
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Require on profile</span>
                    <Pill
                      enabled={status.attributes.email.profileRequired}
                      onClick={() =>
                        post({ target: "profileRequired", attribute: "email", profileRequired: !status.attributes.email.profileRequired })
                      }
                    />
                  </div>
                </div>
              </div>

              <div>
                <p className="mb-1 font-semibold text-violet-800">Phone attribute</p>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span>Use as identifier</span>
                    <Pill
                      enabled={status.attributes.phoneNumber.identifierActive}
                      onClick={() =>
                        post({
                          target: "identifierActive",
                          attribute: "phone_number",
                          active: !status.attributes.phoneNumber.identifierActive,
                        })
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Default auth method</span>
                    <Select
                      value={status.attributes.phoneNumber.defaultMethod}
                      options={[
                        { value: "password", label: "Password" },
                        { value: "phone_otp", label: "Phone OTP" },
                      ]}
                      onChange={(v) => post({ target: "phoneDefaultMethod", defaultMethod: v })}
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Allow signup</span>
                    <Select
                      value={status.attributes.phoneNumber.signupStatus}
                      options={SIGNUP_STATUS_OPTIONS}
                      onChange={(v) => post({ target: "signupStatus", attribute: "phone_number", status: v })}
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Verify on signup</span>
                    <Pill
                      enabled={status.attributes.phoneNumber.signupVerificationActive}
                      onClick={() =>
                        post({
                          target: "signupVerificationActive",
                          attribute: "phone_number",
                          active: !status.attributes.phoneNumber.signupVerificationActive,
                        })
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Require on profile</span>
                    <Pill
                      enabled={status.attributes.phoneNumber.profileRequired}
                      onClick={() =>
                        post({
                          target: "profileRequired",
                          attribute: "phone_number",
                          profileRequired: !status.attributes.phoneNumber.profileRequired,
                        })
                      }
                    />
                  </div>
                </div>
              </div>

              <div>
                {/* No "Default auth method" control here — unlike email/phone_number,
                    username.identifier has no default_method field in the Management
                    API; username-based login only ever goes through password. */}
                <p className="mb-1 font-semibold text-violet-800">Username attribute</p>
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span>Use as identifier</span>
                    <Pill
                      enabled={status.attributes.username.identifierActive}
                      onClick={() =>
                        post({
                          target: "identifierActive",
                          attribute: "username",
                          active: !status.attributes.username.identifierActive,
                        })
                      }
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Allow signup</span>
                    <Select
                      value={status.attributes.username.signupStatus}
                      options={SIGNUP_STATUS_OPTIONS}
                      onChange={(v) => post({ target: "signupStatus", attribute: "username", status: v })}
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <span>Require on profile</span>
                    <Pill
                      enabled={status.attributes.username.profileRequired}
                      onClick={() =>
                        post({
                          target: "profileRequired",
                          attribute: "username",
                          profileRequired: !status.attributes.username.profileRequired,
                        })
                      }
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
