import { NextRequest, NextResponse } from "next/server"
import {
  getEmailProviderStatus,
  setEmailProviderEnabled,
  getPhoneProviderStatus,
  setPhoneProviderDisabled,
  getMfaPolicy,
  setMfaPolicy,
  ManagementApiError,
  type EmailProviderStatus,
  type PhoneProviderStatus,
  type MfaPolicy,
} from "@/lib/auth0-management"

// Backs ProviderToggleDebug — flips the tenant's custom email/phone
// provider on or off via the Management API, purely so a demo can show
// what happens when passwordless OTP delivery is unavailable (e.g. the
// fallback UI, error states) without actually breaking credentials.
// Tenant-wide, not user-scoped — unlike every other debug route, this one
// MUTATES shared Auth0 tenant config. Still gated on the same single flag
// every other debug widget uses (NOT also on NODE_ENV !== "production" —
// this app's demo deployments run with NODE_ENV=production on Vercel, so
// that would disable the feature in the exact environment it's meant to
// be demoed from; NEXT_PUBLIC_SHOW_DEBUG_WIDGETS=false is the intended way
// to turn this off for a real production deployment).
const ALLOWED = process.env.NEXT_PUBLIC_SHOW_DEBUG_WIDGETS !== "false"

function forbidden() {
  return NextResponse.json({ error: "Provider toggling is disabled in this environment" }, { status: 404 })
}

// Email and phone each need their own Management API scope
// (read:email_provider / read:phone_providers) — if only one is missing,
// Promise.all would reject the whole response and hide the provider that
// DID load, making a scope problem on one look like a total outage. Each
// is fetched and reported independently instead, with per-provider errors
// (e.g. a 403 from a missing scope) surfaced rather than swallowed.
async function loadEmailStatus(): Promise<{ status: EmailProviderStatus | null; error: string | null }> {
  try {
    return { status: await getEmailProviderStatus(), error: null }
  } catch (err) {
    return { status: null, error: err instanceof Error ? err.message : "Failed to load email provider" }
  }
}

async function loadPhoneStatus(): Promise<{ status: PhoneProviderStatus | null; error: string | null }> {
  try {
    return { status: await getPhoneProviderStatus(), error: null }
  } catch (err) {
    return { status: null, error: err instanceof Error ? err.message : "Failed to load phone provider" }
  }
}

async function loadMfaPolicy(): Promise<{ status: MfaPolicy | null; error: string | null }> {
  try {
    return { status: await getMfaPolicy(), error: null }
  } catch (err) {
    return { status: null, error: err instanceof Error ? err.message : "Failed to load MFA policy" }
  }
}

export async function GET() {
  if (!ALLOWED) return forbidden()

  const [email, phone, mfaPolicy] = await Promise.all([loadEmailStatus(), loadPhoneStatus(), loadMfaPolicy()])
  return NextResponse.json({ email, phone, mfaPolicy })
}

export async function POST(request: NextRequest) {
  if (!ALLOWED) return forbidden()

  const body = (await request.json().catch(() => null)) as
    | { target: "email"; enabled: boolean }
    | { target: "phone"; enabled: boolean; providerId: string }
    | { target: "mfaPolicy"; policy: MfaPolicy }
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
    } else if (body.target === "mfaPolicy") {
      await setMfaPolicy(body.policy)
    } else {
      return NextResponse.json({ error: "target must be 'email', 'phone', or 'mfaPolicy'" }, { status: 400 })
    }
  } catch (err) {
    const status = err instanceof ManagementApiError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Failed to update provider"
    return NextResponse.json({ error: message }, { status })
  }

  const [email, phone, mfaPolicy] = await Promise.all([loadEmailStatus(), loadPhoneStatus(), loadMfaPolicy()])
  return NextResponse.json({ email, phone, mfaPolicy })
}
