import { type NextRequest, NextResponse } from "next/server"
import { cookies } from "next/headers"
import { auth0 } from "@/lib/auth0"
import { completeConnectedAccount, MyAccountApiError } from "@/lib/auth0-myaccount"

const APP_BASE_URL =
  process.env.APP_BASE_URL ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000")

const CALLBACK_URI = `${APP_BASE_URL}/api/account/connected-accounts/callback`

function redirectToAccount(params: Record<string, string>) {
  const url = new URL("/account", APP_BASE_URL)
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v)
  return NextResponse.redirect(url)
}

export async function GET(request: NextRequest) {
  // Auth0 redirects here unauthenticated — validate the session before reading
  // anything sensitive from the cookie.
  if (!auth0) return redirectToAccount({ ca_error: "Auth0 not configured" })
  const session = await auth0.getSession()
  if (!session?.user) return redirectToAccount({ ca_error: "Session expired" })

  const { searchParams } = new URL(request.url)
  const connectCode = searchParams.get("connect_code") ?? searchParams.get("code")
  const returnedState = searchParams.get("state")
  const oauthError = searchParams.get("error")
  const oauthErrorDesc = searchParams.get("error_description")

  if (oauthError) {
    return redirectToAccount({
      ca_error: oauthErrorDesc ?? oauthError,
    })
  }

  if (!connectCode || !returnedState) {
    return redirectToAccount({ ca_error: "Missing connect_code or state" })
  }

  const jar = await cookies()
  const raw = jar.get("ca_connect_session")?.value
  jar.delete("ca_connect_session")

  if (!raw) {
    return redirectToAccount({ ca_error: "Connect session expired or missing" })
  }

  let stored: { authSession: string; state: string }
  try {
    stored = JSON.parse(raw) as { authSession: string; state: string }
  } catch {
    return redirectToAccount({ ca_error: "Malformed connect session" })
  }

  if (stored.state !== returnedState) {
    return redirectToAccount({ ca_error: "State mismatch — possible CSRF" })
  }

  try {
    const account = await completeConnectedAccount({
      authSession: stored.authSession,
      connectCode,
      redirectUri: CALLBACK_URI,
    })
    return redirectToAccount({ ca_connected: account.connection })
  } catch (err) {
    const message =
      err instanceof MyAccountApiError
        ? err.message
        : err instanceof Error
          ? err.message
          : "Unknown error"
    return redirectToAccount({ ca_error: message })
  }
}
