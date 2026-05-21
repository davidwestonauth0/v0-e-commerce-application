import { NextResponse } from "next/server"
import { decodeJwt } from "jose"
import { auth0, isAuth0Configured } from "@/lib/auth0"

// Diagnostic: shows what's actually in the Auth0 session for the current
// user. Available in production as well — it never returns the access token
// itself, only metadata (token_type, claims) about the caller's own session.
export async function GET() {
  const envFlags = {
    AUTH0_DPOP_PUBLIC_KEY: Boolean(process.env.AUTH0_DPOP_PUBLIC_KEY),
    AUTH0_DPOP_PRIVATE_KEY: Boolean(process.env.AUTH0_DPOP_PRIVATE_KEY),
    isAuth0Configured,
  }

  if (!auth0) {
    return NextResponse.json({ envFlags, session: null })
  }

  let session
  try {
    session = await auth0.getSession()
  } catch (err) {
    return NextResponse.json({
      envFlags,
      error: err instanceof Error ? err.message : String(err),
    })
  }

  if (!session) {
    return NextResponse.json({ envFlags, session: null })
  }

  let tokenInfo: Record<string, unknown> = {}
  try {
    const tokenSet = await auth0.getAccessToken()
    const claims = decodeJwt(tokenSet.token)
    tokenInfo = {
      token_type: tokenSet.token_type ?? "(absent)",
      hasCnfJkt: Boolean((claims as { cnf?: { jkt?: string } }).cnf?.jkt),
      aud: claims.aud,
      iss: claims.iss,
      scope: claims.scope,
      exp: claims.exp,
    }
  } catch (err) {
    tokenInfo = { error: err instanceof Error ? err.message : String(err) }
  }

  return NextResponse.json({
    envFlags,
    user: { sub: session.user?.sub, email: session.user?.email },
    tokenInfo,
  })
}
