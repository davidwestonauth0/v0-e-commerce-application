import { NextRequest, NextResponse } from "next/server"
import { getDomain } from "@/lib/auth0"

// Browser fallback for the kiosk's QR "Smart Link"
// (https://{APP_BASE_URL}/kiosk/activate?user_code=...): if the phone's
// default camera opens this in a browser instead of the Maison Android app
// (App Link not installed/verified), redirect straight to Auth0's own
// hosted device-activation page so the customer can confirm the code by
// logging in on the web as normal. Deliberately unauthenticated and public
// — same posture as /kiosk itself; already excluded from the Auth0 proxy
// matcher (proxy.ts excludes any path starting with "kiosk").
export async function GET(request: NextRequest) {
  const userCode = request.nextUrl.searchParams.get("user_code")
  if (!userCode) {
    return NextResponse.json({ error: "Missing user_code" }, { status: 400 })
  }

  const domain = getDomain()
  if (!domain) {
    return NextResponse.json({ error: "Auth0 domain is not configured" }, { status: 503 })
  }

  const activateUrl = `https://${domain}/activate?user_code=${encodeURIComponent(userCode)}`
  return NextResponse.redirect(activateUrl)
}
