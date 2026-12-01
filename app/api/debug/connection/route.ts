import { NextRequest, NextResponse } from "next/server"
import {
  getConnectionConfigStatus,
  setConnectionAuthMethodEnabled,
  setConnectionIdentifierActive,
  setConnectionEmailVerificationMethod,
  setConnectionEmailDefaultMethod,
  setConnectionPhoneDefaultMethod,
  setConnectionSignupStatus,
  setConnectionSignupVerificationActive,
  setConnectionAttributeProfileRequired,
  ManagementApiError,
  type SignupStatus,
} from "@/lib/auth0-management"

// Backs ConnectionConfigDebug — flips which identifier attributes
// (email/phone/username) and authentication methods (password/passkey/
// email_otp/phone_otp) are active on the database connection via the
// Management API. Tenant-wide, not user-scoped — same gating as
// app/api/debug/providers/route.ts.
const ALLOWED = process.env.NEXT_PUBLIC_SHOW_DEBUG_WIDGETS !== "false"

function forbidden() {
  return NextResponse.json({ error: "Connection config toggling is disabled in this environment" }, { status: 404 })
}

export async function GET() {
  if (!ALLOWED) return forbidden()

  try {
    const status = await getConnectionConfigStatus()
    return NextResponse.json({ status, error: null })
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load connection config"
    return NextResponse.json({ status: null, error: message })
  }
}

type PostBody =
  | { target: "authMethod"; method: "password" | "passkey" | "email_otp" | "phone_otp"; enabled: boolean }
  | { target: "identifierActive"; attribute: "email" | "phone_number" | "username"; active: boolean }
  | { target: "emailVerificationMethod"; verificationMethod: "link" | "otp" }
  | { target: "emailDefaultMethod"; defaultMethod: "password" | "email_otp" }
  | { target: "phoneDefaultMethod"; defaultMethod: "password" | "phone_otp" }
  | { target: "signupStatus"; attribute: "email" | "phone_number" | "username"; status: SignupStatus }
  | { target: "signupVerificationActive"; attribute: "email" | "phone_number"; active: boolean }
  | { target: "profileRequired"; attribute: "email" | "phone_number" | "username"; profileRequired: boolean }

export async function POST(request: NextRequest) {
  if (!ALLOWED) return forbidden()

  const body = (await request.json().catch(() => null)) as PostBody | null
  if (!body || !("target" in body)) {
    return NextResponse.json({ error: "target is required" }, { status: 400 })
  }

  try {
    let status
    switch (body.target) {
      case "authMethod":
        status = await setConnectionAuthMethodEnabled(body.method, body.enabled)
        break
      case "identifierActive":
        status = await setConnectionIdentifierActive(body.attribute, body.active)
        break
      case "emailVerificationMethod":
        status = await setConnectionEmailVerificationMethod(body.verificationMethod)
        break
      case "emailDefaultMethod":
        status = await setConnectionEmailDefaultMethod(body.defaultMethod)
        break
      case "phoneDefaultMethod":
        status = await setConnectionPhoneDefaultMethod(body.defaultMethod)
        break
      case "signupStatus":
        status = await setConnectionSignupStatus(body.attribute, body.status)
        break
      case "signupVerificationActive":
        status = await setConnectionSignupVerificationActive(body.attribute, body.active)
        break
      case "profileRequired":
        status = await setConnectionAttributeProfileRequired(body.attribute, body.profileRequired)
        break
      default:
        return NextResponse.json({ error: "Unrecognized target" }, { status: 400 })
    }
    return NextResponse.json({ status, error: null })
  } catch (err) {
    const statusCode = err instanceof ManagementApiError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Failed to update connection config"
    return NextResponse.json({ error: message }, { status: statusCode })
  }
}
