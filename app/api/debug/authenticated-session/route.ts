import { NextResponse } from "next/server"
import { auth0, isAuth0Configured } from "@/lib/auth0"
import { getMyAccountToken, getAudience as getMyAccountAudience } from "@/lib/auth0-myaccount"

// Backs AuthenticatedSessionDebug — unlike /api/debug/session (which
// deliberately never returns raw tokens), this route exists specifically to
// hand the current user's own ID/access tokens back to their own browser for
// jwt.io inspection. That's not a new exposure (same-origin fetch, same
// user's own session, same trust boundary as kiosk-app.tsx decoding its own
// ID token client-side) — but it's still a debug-only surface, so it's
// gated behind the same flag that hides the widgets themselves and 404s
// outright when that's off, rather than relying on the client to not call it.
const SHOW_DEBUG_WIDGETS = process.env.NEXT_PUBLIC_SHOW_DEBUG_WIDGETS !== "false"

export async function GET() {
  if (!SHOW_DEBUG_WIDGETS) {
    return NextResponse.json({ error: "Debug widgets are disabled" }, { status: 404 })
  }
  if (!isAuth0Configured || !auth0) {
    return NextResponse.json({ session: null })
  }

  const session = await auth0.getSession()
  if (!session?.user) {
    return NextResponse.json({ session: null })
  }

  let accessToken: string | null = null
  let accessTokenError: string | null = null
  try {
    const tokenSet = await auth0.getAccessToken()
    accessToken = tokenSet.token
  } catch (err) {
    accessTokenError = err instanceof Error ? err.message : String(err)
  }

  // MRRT: exchanges the SAME refresh token this session already holds for
  // an access token on a different audience (the My Account API) — real
  // cross-audience exchange, not a simulation, so this passes refresh: true
  // explicitly to mint a fresh token on every call (getMyAccountToken
  // defaults to false everywhere else, to avoid doing this on every normal
  // My Account API request too).
  let mrrtToken: string | null = null
  let mrrtAudience: string | null = null
  let mrrtError: string | null = null
  try {
    mrrtToken = await getMyAccountToken(undefined, true)
    mrrtAudience = getMyAccountAudience()
  } catch (err) {
    mrrtError = err instanceof Error ? err.message : String(err)
  }

  return NextResponse.json({
    session: {
      sub: session.user.sub,
      email: session.user.email,
      idToken: session.tokenSet?.idToken ?? null,
      accessToken,
      accessTokenError,
      scope: session.tokenSet?.scope ?? null,
      audience: session.tokenSet?.audience ?? null,
      expiresAt: session.tokenSet?.expiresAt ?? null,
      mrrtToken,
      mrrtAudience,
      mrrtError,
    },
  })
}
