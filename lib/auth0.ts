import { Auth0Client } from "@auth0/nextjs-auth0/server"
import { NextResponse } from "next/server"
import { authSessionStore } from "@/lib/auth0-session-store"
import { poppyConfig } from "@/lib/poppy-config"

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
      // NOT pushedAuthorizationRequests — tried and REVERTED 2026-11-04.
      // It does fix the Vercel header-length issue below, but it's
      // unverified whether Auth0's session_transfer_token (native-to-web
      // SSO) is actually honored when delivered via a resolved PAR
      // request_uri rather than directly on /authorize — and this flag is
      // global, so enabling it silently moved EVERY startInteractiveLogin
      // call (including the session-transfer-token-bearing one in
      // app/api/auth/passkey/session/route.ts) onto PAR tenant-wide, not
      // just the long-token case. Confirmed via a live PAR-redirect-then-
      // follow test that an invalid session_transfer_token produces an
      // ambiguous result (falls through to a normal login screen) either
      // way, so this couldn't be verified safe without a real token. Do
      // not re-enable without confirming Auth0 actually processes
      // session_transfer_token from a PAR-resolved request object.
      //
      // The actual bug this was fixing: a long custom authorizationParameters
      // value (anon_transfer_token, a ~700-char JWE, attached by
      // app/api/auth/passkey/session/route.ts) silently disappears from the
      // Location header of the /authorize redirect ONLY on Vercel, not on a
      // local Node server running the identical code — reproduced side by
      // side against the same deployed route, confirmed NOT a length
      // threshold (even an 8-char value was dropped) — see PR discussion /
      // conversation log, not yet re-diagnosed.
      // Native anonymous session management. The SDK automatically mints and
      // attaches anon_transfer_token to every startInteractiveLogin call when
      // this feature is enabled, using its own encrypted app-domain cookie
      // (auth0_anon) rather than a caller-supplied query param — which the SDK
      // now explicitly strips as a session-fixation mitigation since v4.33.0.
      // The old hand-rolled mechanism (browser → raw /anonymous/token → JWT in
      // localStorage → withAnonTransferToken()) is replaced by:
      //   - POST /api/anon-session → creates/updates session server-side
      //   - SDK auto-mints & attaches the ticket inside startInteractiveLogin
      // clearAnonymousSessionOnLogin defaults to true — SDK auto-clears after login.
      // @ts-ignore — anonymousSession is in 4.33.0 but local node_modules may lag; Vercel resolves 4.33.0
      anonymousSession: {
        enabled: true,
        audience: ORDERS_AUDIENCE || undefined,
        scope: "orders:read orders:write",
      },
      authorizationParameters: {
        audience: ORDERS_AUDIENCE || undefined,
        scope: "openid profile email offline_access orders:read orders:write",
      },
      // Personal Agent Protocol (Poppy) — serves /.well-known/poppy.json and
      // /.well-known/oauth-protected-resource itself (see
      // app/.well-known/oauth-protected-resource/mcp/route.ts for where the
      // MCP resource's own RFC 9728 metadata moved to, to avoid colliding
      // with this), accepts Auth0's browser-join handoff at the login route,
      // and tells agent logins apart from people via auth0.poppy.getContext().
      poppy: { config: poppyConfig },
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
