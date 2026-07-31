import { NextResponse } from "next/server"
import { auth0 } from "@/lib/auth0"

// Silent (prompt=none) re-auth after an address update, so the session's ID
// token claims refresh immediately instead of only at the next full login.
export async function GET() {
  if (!auth0) {
    return new NextResponse("Auth0 is not configured.", { status: 503 })
  }
  return auth0.startInteractiveLogin({
    authorizationParameters: { prompt: "none" },
    returnTo: "/account?updated=1",
  })
}
