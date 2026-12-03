"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { User, Plus, Trash2, Terminal, RefreshCw } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { Profile, UpdateProfileInput } from "@/lib/auth0-myaccount"

const EDITABLE_FIELDS = ["given_name", "family_name", "name", "nickname", "picture"] as const
type EditableField = (typeof EDITABLE_FIELDS)[number]

const FIELD_LABELS: Record<EditableField, string> = {
  given_name: "First name",
  family_name: "Last name",
  name: "Display name",
  nickname: "Nickname",
  picture: "Picture URL",
}

interface AttributeRow {
  key: string
  value: string
  type: "string" | "number" | "boolean" | "json"
}

interface ProfileHttpLog {
  id: string
  timestamp: string
  request: {
    method: string
    url: string
    headers: Record<string, string>
    body: unknown
  }
  response: {
    status: number
    statusText: string
    headers: Record<string, string>
    body: unknown
  }
}

interface ProfileSectionProps {
  profile: Profile | null
  error?: string | null
}

// A field is read-only if profile_policy marks it so (eg sourced from a
// social/enterprise IdP) — the My Account API rejects a write to it
// regardless, so the form disables it up front rather than round-tripping a
// 403.
function isReadOnly(profile: Profile, field: EditableField): boolean {
  return profile.profile_policy?.[`/${field}`]?.access === "read_only"
}

function isAttributesReadOnly(profile: Profile): boolean {
  return profile.profile_policy?.["/attributes"]?.access === "read_only"
}

function attributesToRows(attributes?: Record<string, unknown>): AttributeRow[] {
  if (!attributes) return []
  return Object.entries(attributes).map(([key, val]) => {
    if (typeof val === "boolean") {
      return { key, value: String(val), type: "boolean" }
    }
    if (typeof val === "number") {
      return { key, value: String(val), type: "number" }
    }
    if (val !== null && typeof val === "object") {
      return { key, value: JSON.stringify(val), type: "json" }
    }
    return { key, value: val == null ? "" : String(val), type: "string" }
  })
}

export function ProfileSection({ profile: initial, error }: ProfileSectionProps) {
  const router = useRouter()
  const [profile, setProfile] = useState(initial)
  const [values, setValues] = useState<Record<EditableField, string>>({
    given_name: initial?.given_name ?? "",
    family_name: initial?.family_name ?? "",
    name: initial?.name ?? "",
    nickname: initial?.nickname ?? "",
    picture: initial?.picture ?? "",
  })

  const [attributeRows, setAttributeRows] = useState<AttributeRow[]>(() =>
    attributesToRows(initial?.attributes),
  )
  const [rawJsonMode, setRawJsonMode] = useState(false)
  const [rawAttributesJson, setRawAttributesJson] = useState(() =>
    JSON.stringify(initial?.attributes ?? {}, null, 2),
  )

  const [saving, setSaving] = useState(false)
  const [refreshing, setRefreshing] = useState(false)
  const [httpLogs, setHttpLogs] = useState<ProfileHttpLog[]>([])
  const [showLogs, setShowLogs] = useState(false)

  function syncFromProfile(next: Profile) {
    setProfile(next)
    setValues({
      given_name: next.given_name ?? "",
      family_name: next.family_name ?? "",
      name: next.name ?? "",
      nickname: next.nickname ?? "",
      picture: next.picture ?? "",
    })
    setAttributeRows(attributesToRows(next.attributes))
    setRawAttributesJson(JSON.stringify(next.attributes ?? {}, null, 2))
  }

  async function handleRefreshProfile() {
    setRefreshing(true)
    const reqUrl = "/api/account/profile"
    const reqHeaders = { Accept: "application/json" }

    console.log("[profile-section] GET /api/account/profile FULL REQUEST:", {
      method: "GET",
      url: reqUrl,
      headers: reqHeaders,
      body: null,
    })

    try {
      const res = await fetch(reqUrl, {
        method: "GET",
        headers: reqHeaders,
        cache: "no-store",
      })
      const resHeaders: Record<string, string> = {}
      res.headers.forEach((v, k) => {
        resHeaders[k] = v
      })
      const payload = (await res.json()) as { data?: Profile; error?: string }

      console.log("[profile-section] GET /api/account/profile FULL RESPONSE:", {
        status: res.status,
        statusText: res.statusText,
        headers: resHeaders,
        body: payload,
      })

      setHttpLogs((prev) => [
        {
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          request: { method: "GET", url: reqUrl, headers: reqHeaders, body: null },
          response: {
            status: res.status,
            statusText: res.statusText,
            headers: resHeaders,
            body: payload,
          },
        },
        ...prev,
      ])

      if (!res.ok || !payload.data) {
        throw new Error(payload.error ?? `Failed to get profile (${res.status})`)
      }

      syncFromProfile(payload.data)
      toast.success("Profile reloaded")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not reload profile")
    } finally {
      setRefreshing(false)
    }
  }

  async function handleSave() {
    if (!profile) return
    setSaving(true)
    try {
      const body: UpdateProfileInput = {}
      for (const field of EDITABLE_FIELDS) {
        if (isReadOnly(profile, field)) continue
        if (values[field].trim()) body[field] = values[field].trim()
      }

      if (!isAttributesReadOnly(profile)) {
        const nextAttrs: Record<string, unknown> = {}

        if (rawJsonMode) {
          let parsed: unknown
          try {
            parsed = JSON.parse(rawAttributesJson || "{}")
          } catch {
            throw new Error("Invalid JSON in attributes editor")
          }
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            throw new Error("attributes must be a JSON object")
          }
          Object.assign(nextAttrs, parsed as Record<string, unknown>)
        } else {
          for (const row of attributeRows) {
            const key = row.key.trim()
            if (!key) continue
            if (row.type === "boolean") {
              nextAttrs[key] = row.value.trim().toLowerCase() === "true"
            } else if (row.type === "number") {
              const num = Number(row.value)
              if (Number.isNaN(num)) {
                throw new Error(`Attribute "${key}" must be a valid number`)
              }
              nextAttrs[key] = num
            } else if (row.type === "json") {
              try {
                nextAttrs[key] = JSON.parse(row.value)
              } catch {
                throw new Error(`Attribute "${key}" contains invalid JSON`)
              }
            } else {
              nextAttrs[key] = row.value
            }
          }
        }

        // Setting a previously existing attribute key to `null` removes it in
        // PATCH /me/v1/profile.
        const previousKeys = Object.keys(profile.attributes ?? {})
        for (const prevKey of previousKeys) {
          if (!(prevKey in nextAttrs)) {
            nextAttrs[prevKey] = null
          }
        }

        if (Object.keys(nextAttrs).length > 0) {
          body.attributes = nextAttrs
        }
      }

      const reqUrl = "/api/account/profile"
      const reqHeaders = { "Content-Type": "application/json" }

      console.log("[profile-section] PATCH /api/account/profile FULL REQUEST:", {
        method: "PATCH",
        url: reqUrl,
        headers: reqHeaders,
        body,
      })

      const res = await fetch(reqUrl, {
        method: "PATCH",
        headers: reqHeaders,
        body: JSON.stringify(body),
      })

      const resHeaders: Record<string, string> = {}
      res.headers.forEach((v, k) => {
        resHeaders[k] = v
      })

      const data = (await res.json()) as { data?: Profile; error?: string }

      console.log("[profile-section] PATCH /api/account/profile FULL RESPONSE:", {
        status: res.status,
        statusText: res.statusText,
        headers: resHeaders,
        body: data,
      })

      setHttpLogs((prev) => [
        {
          id: crypto.randomUUID(),
          timestamp: new Date().toISOString(),
          request: { method: "PATCH", url: reqUrl, headers: reqHeaders, body },
          response: {
            status: res.status,
            statusText: res.statusText,
            headers: resHeaders,
            body: data,
          },
        },
        ...prev,
      ])

      if (!res.ok || !data.data) {
        throw new Error(data.error ?? `Failed to update profile (${res.status})`)
      }
      syncFromProfile(data.data)
      toast.success("Profile updated")
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update profile")
    } finally {
      setSaving(false)
    }
  }

  const attributesReadOnly = profile ? isAttributesReadOnly(profile) : false

  return (
    <section>
      <div className="flex items-center justify-between gap-2 mb-4">
        <div className="flex items-center gap-2">
          <User className="h-5 w-5 text-muted-foreground" />
          <h2 className="text-xl font-semibold">Profile</h2>
        </div>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={handleRefreshProfile}
            disabled={refreshing || saving}
          >
            {refreshing ? (
              <Spinner className="h-3.5 w-3.5 mr-1.5" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
            )}
            GET /profile
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setShowLogs((v) => !v)}
          >
            <Terminal className="h-3.5 w-3.5 mr-1.5" />
            {showLogs ? "Hide Logs" : `Logs (${httpLogs.length})`}
          </Button>
        </div>
      </div>

      {error ? (
        <div className="bg-card border border-border rounded-lg p-6">
          <p className="text-sm text-muted-foreground">We couldn&apos;t load your profile.</p>
          <p className="mt-2 text-xs text-muted-foreground font-mono break-words">{error}</p>
        </div>
      ) : !profile ? (
        <div className="bg-card border border-border rounded-lg p-8 text-center">
          <p className="text-muted-foreground">No profile data available.</p>
        </div>
      ) : (
        <div className="bg-card border border-border rounded-lg p-6 space-y-6">
          <div className="grid gap-4 sm:grid-cols-2">
            {EDITABLE_FIELDS.map((field) => {
              const readOnly = isReadOnly(profile, field)
              return (
                <div key={field} className="space-y-1.5">
                  <Label htmlFor={`profile-${field}`}>{FIELD_LABELS[field]}</Label>
                  <Input
                    id={`profile-${field}`}
                    value={values[field]}
                    disabled={saving || readOnly}
                    onChange={(e) => setValues((prev) => ({ ...prev, [field]: e.target.value }))}
                  />
                  {readOnly && (
                    <p className="text-xs text-muted-foreground">
                      Managed by {profile.profile_policy?.[`/${field}`]?.source ?? "your identity provider"} — can&apos;t be edited here.
                    </p>
                  )}
                </div>
              )
            })}
          </div>

          {/* Editable `attributes` field (GET & PATCH /me/v1/profile) */}
          <div className="border-t border-border pt-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <div className="flex items-center gap-2">
                  <Label className="text-sm font-medium">Custom Attributes (attributes)</Label>
                  <span className="rounded bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                    {profile.profile_policy?.["/attributes"]?.access ?? "read_write"}
                  </span>
                </div>
                <p className="text-xs text-muted-foreground mt-0.5">
                  Backed by <code className="font-mono">attributes</code> on{" "}
                  <code className="font-mono">/me/v1/profile</code> (up to 10 keys per PATCH).
                </p>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={saving || attributesReadOnly}
                  onClick={() => {
                    if (!rawJsonMode) {
                      const obj: Record<string, unknown> = {}
                      for (const r of attributeRows) {
                        const k = r.key.trim()
                        if (!k) continue
                        if (r.type === "boolean") obj[k] = r.value.trim().toLowerCase() === "true"
                        else if (r.type === "number") obj[k] = Number(r.value)
                        else if (r.type === "json") {
                          try {
                            obj[k] = JSON.parse(r.value)
                          } catch {
                            obj[k] = r.value
                          }
                        } else obj[k] = r.value
                      }
                      setRawAttributesJson(JSON.stringify(obj, null, 2))
                    } else {
                      try {
                        const parsed = JSON.parse(rawAttributesJson || "{}")
                        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
                          setAttributeRows(attributesToRows(parsed as Record<string, unknown>))
                        }
                      } catch {
                        // keep existing rows if JSON is mid-edit
                      }
                    }
                    setRawJsonMode((v) => !v)
                  }}
                >
                  {rawJsonMode ? "Key/Value View" : "Raw JSON"}
                </Button>

                {!rawJsonMode && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={saving || attributesReadOnly || attributeRows.length >= 10}
                    onClick={() =>
                      setAttributeRows((prev) => [
                        ...prev,
                        { key: "", value: "", type: "string" },
                      ])
                    }
                  >
                    <Plus className="h-3.5 w-3.5 mr-1" />
                    Add attribute
                  </Button>
                )}
              </div>
            </div>

            {attributesReadOnly ? (
              <p className="text-xs text-muted-foreground">
                Custom attributes are marked read-only by your profile policy.
              </p>
            ) : rawJsonMode ? (
              <textarea
                rows={6}
                disabled={saving}
                value={rawAttributesJson}
                onChange={(e) => setRawAttributesJson(e.target.value)}
                className="w-full rounded-md border border-input bg-background px-3 py-2 font-mono text-xs focus:outline-none focus:ring-2 focus:ring-ring"
              />
            ) : attributeRows.length === 0 ? (
              <div className="rounded-md border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                No custom attributes returned on <code className="font-mono">profile.attributes</code>.
                Click <strong>Add attribute</strong> to add a key/value pair.
              </div>
            ) : (
              <div className="space-y-2">
                {attributeRows.map((row, idx) => (
                  <div
                    key={idx}
                    className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
                  >
                    <Input
                      placeholder="key (eg theme)"
                      value={row.key}
                      disabled={saving}
                      onChange={(e) => {
                        const next = [...attributeRows]
                        next[idx] = { ...row, key: e.target.value }
                        setAttributeRows(next)
                      }}
                      className="font-mono text-xs sm:w-1/3"
                    />
                    <select
                      value={row.type}
                      disabled={saving}
                      onChange={(e) => {
                        const next = [...attributeRows]
                        next[idx] = {
                          ...row,
                          type: e.target.value as AttributeRow["type"],
                        }
                        setAttributeRows(next)
                      }}
                      className="h-9 rounded-md border border-input bg-background px-2.5 text-xs"
                    >
                      <option value="string">string</option>
                      <option value="number">number</option>
                      <option value="boolean">boolean</option>
                      <option value="json">json</option>
                    </select>
                    <Input
                      placeholder="value"
                      value={row.value}
                      disabled={saving}
                      onChange={(e) => {
                        const next = [...attributeRows]
                        next[idx] = { ...row, value: e.target.value }
                        setAttributeRows(next)
                      }}
                      className="font-mono text-xs flex-1"
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      disabled={saving}
                      onClick={() =>
                        setAttributeRows((prev) => prev.filter((_, i) => i !== idx))
                      }
                    >
                      <Trash2 className="h-4 w-4 text-muted-foreground hover:text-destructive" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="text-xs text-muted-foreground space-y-0.5 border-t border-border pt-4">
            <p>Email: {profile.email ?? "—"} {profile.email_verified ? "(verified)" : ""}</p>
            {profile.phone_number && <p>Phone: {profile.phone_number} {profile.phone_verified ? "(verified)" : ""}</p>}
            {profile.username && <p>Username: {profile.username}</p>}
          </div>

          <Button onClick={handleSave} disabled={saving}>
            {saving && <Spinner className="h-4 w-4 mr-2" />}
            Save changes
          </Button>

          {/* Collapsible Request & Response Log Panel */}
          {showLogs && (
            <div className="border-t border-border pt-4 space-y-3">
              <div className="flex items-center justify-between">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Profile API Request &amp; Response Log
                </p>
                {httpLogs.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => setHttpLogs([])}
                  >
                    Clear
                  </Button>
                )}
              </div>

              <div className="space-y-3 max-h-96 overflow-y-auto">
                {httpLogs.map((entry) => (
                  <div
                    key={entry.id}
                    className="rounded-md border border-border bg-muted/40 p-3 font-mono text-xs space-y-2"
                  >
                    <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>
                        <strong>{entry.request.method}</strong> {entry.request.url} →{" "}
                        <strong>HTTP {entry.response.status}</strong>
                      </span>
                      <span>{entry.timestamp}</span>
                    </div>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                      <div>
                        <p className="text-[10px] uppercase text-muted-foreground mb-1">
                          Full Request
                        </p>
                        <pre className="overflow-x-auto rounded bg-background p-2 text-[11px] border border-border">
                          {JSON.stringify(entry.request, null, 2)}
                        </pre>
                      </div>
                      <div>
                        <p className="text-[10px] uppercase text-muted-foreground mb-1">
                          Full Response
                        </p>
                        <pre className="overflow-x-auto rounded bg-background p-2 text-[11px] border border-border">
                          {JSON.stringify(entry.response, null, 2)}
                        </pre>
                      </div>
                    </div>
                  </div>
                ))}

                <div className="rounded-md border border-border bg-muted/20 p-3 font-mono text-xs">
                  <p className="text-[10px] uppercase text-muted-foreground mb-1">
                    Current Profile Payload (including attributes &amp; profile_policy)
                  </p>
                  <pre className="overflow-x-auto rounded bg-background p-2 text-[11px] border border-border">
                    {JSON.stringify(profile, null, 2)}
                  </pre>
                </div>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}
