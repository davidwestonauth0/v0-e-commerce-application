import { NextRequest, NextResponse } from "next/server"
import { cookies } from "next/headers"
import { completePasskeyLogin, PasskeyLoginError } from "@/lib/auth0-passkey-login"

export async function POST(request: NextRequest) {
  let body: { auth_session?: string; authn_response?: unknown; return_to?: string }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  if (!body.auth_session || !body.authn_response) {
    return NextResponse.json({ error: "auth_session and authn_response are required" }, { status: 400 })
  }

  // Thread the guest session ID through the Auth0 redirect as a correlation
  // ID so claim-guest-order can use it without relying solely on the cookie —
  // a returning guest mid-checkout may have a new guest order to claim too.
  const jar = await cookies()
  const guestSid = jar.get("guest_sid")?.value
  const claimUrl = guestSid
    ? `/api/auth/claim-guest-order?sid=${guestSid}`
    : "/api/auth/claim-guest-order"

  try {
    const redirect_url = await completePasskeyLogin({
      authSession: body.auth_session,
      authnResponse: body.authn_response,
      returnTo: body.return_to ?? claimUrl,
    })
    return NextResponse.json({ redirect_url })
  } catch (err) {
    const status = err instanceof PasskeyLoginError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Failed to complete passkey login"
    return NextResponse.json({ error: message }, { status })
  }
}
