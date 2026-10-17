import { NextRequest, NextResponse } from "next/server"
import {
  getEmailProviderStatus,
  setEmailProviderEnabled,
  getPhoneProviderStatus,
  setPhoneProviderDisabled,
  ManagementApiError,
} from "@/lib/auth0-management"

// Backs ProviderToggleDebug — flips the tenant's custom email/phone
// provider on or off via the Management API, purely so a demo can show
// what happens when passwordless OTP delivery is unavailable (e.g. the
// fallback UI, error states) without actually breaking credentials.
// Tenant-wide, not user-scoped — unlike every other debug route, this one
// MUTATES shared Auth0 tenant config, so it's gated more strictly than the
// NEXT_PUBLIC_SHOW_DEBUG_WIDGETS flag alone: disabled in production outright,
// regardless of that flag.
const SHOW_DEBUG_WIDGETS = process.env.NEXT_PUBLIC_SHOW_DEBUG_WIDGETS !== "false"
const ALLOWED = SHOW_DEBUG_WIDGETS && process.env.NODE_ENV !== "production"

function forbidden() {
  return NextResponse.json({ error: "Provider toggling is disabled in this environment" }, { status: 404 })
}

export async function GET() {
  if (!ALLOWED) return forbidden()

  try {
    const [email, phone] = await Promise.all([getEmailProviderStatus(), getPhoneProviderStatus()])
    return NextResponse.json({ email, phone })
  } catch (err) {
    const status = err instanceof ManagementApiError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Failed to load provider status"
    return NextResponse.json({ error: message }, { status })
  }
}

export async function POST(request: NextRequest) {
  if (!ALLOWED) return forbidden()

  const body = (await request.json().catch(() => null)) as
    | { target: "email"; enabled: boolean }
    | { target: "phone"; enabled: boolean; providerId: string }
    | null
  if (!body || !("target" in body)) {
    return NextResponse.json({ error: "target and enabled are required" }, { status: 400 })
  }

  try {
    if (body.target === "email") {
      await setEmailProviderEnabled(body.enabled)
    } else if (body.target === "phone") {
      if (!body.providerId) {
        return NextResponse.json({ error: "providerId is required to toggle the phone provider" }, { status: 400 })
      }
      // Phone's API uses `disabled`, the inverse of this route's `enabled` —
      // flipped here so the client only ever has to think in "enabled" terms.
      await setPhoneProviderDisabled(body.providerId, !body.enabled)
    } else {
      return NextResponse.json({ error: "target must be 'email' or 'phone'" }, { status: 400 })
    }
  } catch (err) {
    const status = err instanceof ManagementApiError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Failed to update provider"
    return NextResponse.json({ error: message }, { status })
  }

  const [email, phone] = await Promise.all([getEmailProviderStatus(), getPhoneProviderStatus()])
  return NextResponse.json({ email, phone })
}
