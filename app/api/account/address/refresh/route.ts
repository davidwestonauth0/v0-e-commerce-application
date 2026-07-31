import { NextResponse } from "next/server"
import { auth0 } from "@/lib/auth0"
import { SESSION_SCOPE } from "@/lib/checkout/prefill"

// Silent (prompt=none) re-auth after an address update, so the session's ID
// token claims refresh immediately instead of only at the next full login.
// Must re-request update:address explicitly — omitting it would fall back to
// the default scope, dropping update:address from the refreshed session and
// forcing another step-up the moment the user lands back on /account.
export async function GET() {
  if (!auth0) {
    return new NextResponse("Auth0 is not configured.", { status: 503 })
  }
  return auth0.startInteractiveLogin({
    authorizationParameters: { prompt: "none", scope: `${SESSION_SCOPE} update:address` },
    returnTo: "/account?updated=1",
  })
}
