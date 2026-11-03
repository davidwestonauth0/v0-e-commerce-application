import { Auth0Client } from "@auth0/nextjs-auth0/server"
import { NextResponse } from "next/server"
import { authSessionStore } from "@/lib/auth0-session-store"

export function getDomain(): string {
  const issuerUrl = process.env.AUTH0_ISSUER_BASE_URL || process.env.AUTH0_DOMAIN || ''
  return issuerUrl.replace(/^https?:\/\//, '').replace(/\/+$/, '')
}

// The Management API (and the My Account API, separately handled in
// lib/auth0-myaccount.ts) isn't served on a custom domain — confirmed live
// ("Service not enabled within domain") calling /api/v2/ against
// login.maison.westondemos.co.uk. Falls back to getDomain() for tenants that
// don't have a custom domain configured at all, where it's already canonical.
export function getCanonicalDomain(): string {
  const canonical = process.env.AUTH0_CANONICAL_DOMAIN || ''
  return canonical
    ? canonical.replace(/^https?:\/\//, '').replace(/\/+$/, '')
    : getDomain()
}

const domain = getDomain()
const clientId = process.env.AUTH0_CLIENT_ID || ''
const clientSecret = process.env.AUTH0_CLIENT_SECRET || ''
const appBaseUrl = process.env.APP_BASE_URL || 'http://localhost:3000'
const secret = process.env.AUTH0_SECRET || 'a-long-secret-value-for-development-only'

export const isAuth0Configured = Boolean(domain && clientId && clientSecret)

export const ORDERS_AUDIENCE =
  process.env.ORDERS_AUDIENCE || process.env.AUTH0_AUDIENCE || ""

const useDPoP = Boolean(
  process.env.AUTH0_DPOP_PUBLIC_KEY && process.env.AUTH0_DPOP_PRIVATE_KEY,
)

export const auth0 = isAuth0Configured
  ? new Auth0Client({
      domain,
      clientId,
      clientSecret,
      appBaseUrl,
      secret,
      useDPoP,
      enableTelemetry: false,
      sessionStore: authSessionStore,
      // Confirmed live (2026-11-03): without PAR, a long custom
      // authorizationParameters value (specifically anon_transfer_token —
      // a full JWE, 500+ chars — attached by
      // app/api/auth/passkey/session/route.ts) silently disappears from the
      // Location header of the /authorize redirect ONLY on Vercel, not on a
      // local Node server running the identical code — reproduced side by
      // side against the same deployed route. Short custom params
      // (correlation_id, session_transfer_token) survive fine; only the
      // long one doesn't, pointing at a Vercel-side limit on individual
      // response header *value* length, not anything in this app's code or
      // the SDK (both independently verified correct). PAR moves the whole
      // authorizationParameters payload to a server-to-server POST to
      // /oauth/par instead, so the browser redirect only ever carries a
      // short request_uri — sidesteps the limit entirely. Tenant confirmed
      // to advertise pushed_authorization_request_endpoint.
      pushedAuthorizationRequests: true,
      authorizationParameters: {
        audience: ORDERS_AUDIENCE || undefined,
        // TEST: online_access instead of offline_access, to see live
        // whether an Online Refresh Token (ORT) survives the My Account API
        // MRRT cross-audience exchange (lib/auth0-myaccount.ts's
        // getMyAccountToken) and the passkey/OTP session-bridge flow
        // (lib/auth0-session-bridge.ts), both of which currently assume a
        // standalone refresh_token. Expect one or both to break — this is
        // deliberately NOT a permanent change; revert once observed.
        scope: "openid profile email online_access orders:read orders:write",
      },
      async onCallback(error, ctx) {
        const base = ctx.appBaseUrl || appBaseUrl
        if (error) {
          const params = new URLSearchParams()
          if (error.code) params.set("error", error.code)
          if (error.message) params.set("error_description", error.message)
          const cause = (error as { cause?: { code?: string; message?: string } }).cause
          if (cause?.code) params.set("error", cause.code)
          if (cause?.message) params.set("error_description", cause.message)
          return NextResponse.redirect(new URL(`/auth/error?${params}`, base))
        }
        return NextResponse.redirect(new URL(ctx.returnTo || "/", base))
      },
    })
  : null

export async function getUser() {
  if (!auth0) return null
  try {
    const session = await auth0.getSession()
    return session?.user || null
  } catch {
    return null
  }
}

// Pure read of the session's cached token data — never calls getAccessToken()
// and so can never trigger a silent refresh_token grant. Used to gate
// sensitive-scope step-up (e.g. update:address): if the granted scope isn't
// already cached, the caller must redirect through an interactive /authorize
// transaction (buildAddressStepUpUrl) rather than let the SDK silently
// re-mint a token via refresh_token — a refresh grant bypasses our Login-flow
// step-up Action entirely (it doesn't go through /authorize), so it would
// happily hand back update:address forever once a user has consented to it
// once, with no way to force MFA again short of revoking the grant at Auth0.
export async function sessionHasScope(scope: string, audience?: string): Promise<boolean> {
  if (!auth0) return false
  let session
  try {
    session = await auth0.getSession()
  } catch {
    return false
  }
  if (!session) return false

  const globalAudience = ORDERS_AUDIENCE || undefined
  const matchesAudience = !audience || audience === (session.tokenSet.audience ?? globalAudience)
  const grantedScope = matchesAudience
    ? session.tokenSet.scope
    : session.accessTokens?.find((t) => t.audience === audience)?.scope

  return Boolean(grantedScope?.split(" ").includes(scope))
}

// The SDK populates session.user from /userinfo, which silently drops
// non-namespaced custom claims (street, city, county, postcode). The ID token
// always carries them. This helper merges the ID token payload into the session
// user so custom claims are available — standard claims from session.user win.
export async function getUserWithClaims() {
  if (!auth0) return null
  try {
    const session = await auth0.getSession()
    if (!session?.user) return null
    const idToken = session.tokenSet?.idToken
    if (!idToken) return session.user
    const [, payloadB64] = idToken.split(".")
    const payload = JSON.parse(Buffer.from(payloadB64, "base64url").toString()) as Record<string, unknown>
    return { ...payload, ...session.user } as typeof session.user
  } catch {
    return null
  }
}
