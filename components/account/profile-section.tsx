"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { User } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import type { Profile } from "@/lib/auth0-myaccount"

const EDITABLE_FIELDS = ["given_name", "family_name", "name", "nickname", "picture"] as const
type EditableField = (typeof EDITABLE_FIELDS)[number]

const FIELD_LABELS: Record<EditableField, string> = {
  given_name: "First name",
  family_name: "Last name",
  name: "Display name",
  nickname: "Nickname",
  picture: "Picture URL",
}

interface ProfileSectionProps {
  profile: Profile | null
  error?: string | null
}

// A field is read-only if profile_policy marks it so (e.g. sourced from a
// social/enterprise IdP) — the My Account API rejects a write to it
// regardless, so the form disables it up front rather than round-tripping a
// 403.
function isReadOnly(profile: Profile, field: EditableField): boolean {
  return profile.profile_policy?.[`/${field}`]?.access === "read_only"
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
  const [saving, setSaving] = useState(false)

  async function handleSave() {
    setSaving(true)
    try {
      const body: Record<string, string> = {}
      for (const field of EDITABLE_FIELDS) {
        if (profile && isReadOnly(profile, field)) continue
        if (values[field].trim()) body[field] = values[field].trim()
      }
      const res = await fetch("/api/account/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })
      const data = (await res.json()) as { data?: Profile; error?: string }
      if (!res.ok || !data.data) {
        throw new Error(data.error ?? `Failed to update profile (${res.status})`)
      }
      setProfile(data.data)
      toast.success("Profile updated")
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update profile")
    } finally {
      setSaving(false)
    }
  }

  return (
    <section>
      <div className="flex items-center gap-2 mb-4">
        <User className="h-5 w-5 text-muted-foreground" />
        <h2 className="text-xl font-semibold">Profile</h2>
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
        <div className="bg-card border border-border rounded-lg p-6 space-y-4">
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

          <div className="text-xs text-muted-foreground space-y-0.5">
            <p>Email: {profile.email ?? "—"} {profile.email_verified ? "(verified)" : ""}</p>
            {profile.phone_number && <p>Phone: {profile.phone_number} {profile.phone_verified ? "(verified)" : ""}</p>}
            {profile.username && <p>Username: {profile.username}</p>}
          </div>

          <Button onClick={handleSave} disabled={saving}>
            {saving && <Spinner className="h-4 w-4 mr-2" />}
            Save changes
          </Button>
        </div>
      )}
    </section>
  )
}
