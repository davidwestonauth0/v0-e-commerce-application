import "server-only"
import { SignJWT } from "jose"
import { cookies } from "next/headers"
import { getDomain } from "@/lib/auth0"
import { recordTokenExchange } from "@/lib/debug-token-log"
import type { User } from "@auth0/nextjs-auth0/types"

// Carries the minted session transfer token from startImpersonation() across
// the /auth/logout round trip to the static redeem page. Auth0's OIDC
// end_session_endpoint validates post_logout_redirect_uri with an exact
// string match — including the query string — so a per-request token can't
// live in that URL (it would need re-allowlisting on every single request).
// A short-lived httpOnly cookie sidesteps that: the redeem page's own URL
// never varies, so only one static entry is ever needed in Allowed Logout
// URLs, and the token travels to it out-of-band.
const PENDING_REDEMPTION_COOKIE = "maison_impersonation_pending"

// Must match the namespace used in
// auth0-actions/post-login-add-roles-claim.js exactly — that Action can't
// read this app's env vars, so keep both in sync by hand.
export const ROLES_CLAIM_NAMESPACE =
  process.env.ROLES_CLAIM_NAMESPACE || "https://maison.example.com/roles"

// Must match REQUIRED_ROLE_NAME in
// auth0-actions/custom-token-exchange-impersonation.js.
export const IMPERSONATION_ROLE = process.env.IMPERSONATION_ROLE || "support_agent"

// Must match the subject_token_type this Token Exchange Profile is
// registered under (see the setup guide) and what
// custom-token-exchange-impersonation.js expects.
const IMPERSONATION_SUBJECT_TOKEN_TYPE = "urn:maison:impersonation-target"

export class ImpersonationError extends Error {}

// UI-gate only, not the security boundary — see the Action's own
// Management API role check for that. getUserWithClaims() (lib/auth0.ts)
// already merges the ID token payload onto the user object, so the
// namespaced roles claim set by the Post-Login Action is available here
// without an extra request.
export function userHasImpersonationRole(user: (User & Record<string, unknown>) | null): boolean {
  if (!user) return false
  const roles = user[ROLES_CLAIM_NAMESPACE]
  return Array.isArray(roles) && roles.includes(IMPERSONATION_ROLE)
}

async function mintTargetSubjectToken(targetUserId: string): Promise<string> {
  const signingSecret = process.env.IMPERSONATION_SIGNING_SECRET || ""
  if (!signingSecret) {
    console.error("[impersonation] IMPERSONATION_SIGNING_SECRET is not configured")
    throw new ImpersonationError("IMPERSONATION_SIGNING_SECRET is not configured")
  }
  const jti = crypto.randomUUID()
  const secret = new TextEncoder().encode(signingSecret)
  const token = await new SignJWT({ target_user_id: targetUserId })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime("60s")
    .setJti(jti)
    .sign(secret)
  console.log("[impersonation] minted subject_token:", { targetUserId, jti, tokenLength: token.length })
  return token
}

// Exchanges our own signed subject_token (naming the target user) plus the
// admin's real Auth0 ID token (proving who's asking, verified by Auth0
// itself before the Action even runs) for a Session Transfer Token — see
// custom-token-exchange-impersonation.js for what actually authorizes this.
export async function requestSessionTransferToken(
  targetUserId: string,
  adminIdToken: string,
  adminClientIp: string | null,
): Promise<string> {
  const domain = getDomain()
  const subjectToken = await mintTargetSubjectToken(targetUserId)

  const clientId = process.env.AUTH0_CLIENT_ID ?? ""
  const clientSecret = process.env.AUTH0_CLIENT_SECRET ?? ""
  if (!clientId || !clientSecret) {
    throw new ImpersonationError("AUTH0_CLIENT_ID / AUTH0_CLIENT_SECRET are not configured")
  }

  const tokenUrl = `https://${domain}/oauth/token`
  const audience = `urn:${domain}:session_transfer`
  console.log("[impersonation] session-transfer exchange request:", {
    url: tokenUrl,
    grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
    audience,
    subject_token_type: IMPERSONATION_SUBJECT_TOKEN_TYPE,
    hasSubjectToken: Boolean(subjectToken),
    actor_token_type: "urn:ietf:params:oauth:token-type:id_token",
    hasActorToken: Boolean(adminIdToken),
    client_id: clientId,
    targetUserId,
    adminClientIp,
  })

  const res = await fetch(tokenUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      // Session Transfer Tokens are IP-bound to whoever calls this endpoint
      // (device binding). Since this call is server-to-server (this app's
      // backend, not the admin's browser), it'd otherwise bind the token to
      // our server's outbound IP — which never matches the admin's browser
      // IP that later redeems it via /authorize, failing with "device
      // binding validation failed due to IP/ASN mismatch" the moment this
      // runs anywhere other than localhost (where both hops happen to share
      // one IP). Forwarding the real IP here is Auth0's documented fix.
      ...(adminClientIp ? { "auth0-forwarded-for": adminClientIp } : {}),
    },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
      audience,
      subject_token_type: IMPERSONATION_SUBJECT_TOKEN_TYPE,
      subject_token: subjectToken,
      actor_token_type: "urn:ietf:params:oauth:token-type:id_token",
      actor_token: adminIdToken,
      client_id: clientId,
      client_secret: clientSecret,
    }),
  })

  const rawBody = await res.text()
  console.log("[impersonation] session-transfer exchange response:", {
    status: res.status,
    statusText: res.statusText,
    bodyLength: rawBody.length,
  })

  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`
    try {
      const errBody = JSON.parse(rawBody) as { error?: string; error_description?: string }
      detail = errBody.error_description || errBody.error || detail
    } catch {
      /* ignore */
    }
    console.error("[impersonation] session-transfer exchange failed:", detail)
    throw new ImpersonationError(`Session delegation exchange failed: ${detail}`)
  }

  const body = JSON.parse(rawBody) as { access_token?: string; issued_token_type?: string }
  if (!body.access_token) {
    console.error("[impersonation] exchange succeeded but no access_token in response:", {
      keys: Object.keys(body),
    })
    throw new ImpersonationError("No session transfer token returned")
  }
  console.log("[impersonation] session transfer token minted:", {
    issued_token_type: body.issued_token_type,
    tokenLength: body.access_token.length,
  })
  // No accessToken field here, deliberately — unlike a normal scoped API
  // access token, this value IS a single-use, device-bound credential that
  // directly redeems into a signed-in session (see
  // buildSessionTransferLoginUrl below). Exposing it over the debug GET
  // route would let anyone who can hit that route impersonate the target
  // user; the metadata is enough to confirm the exchange happened.
  recordTokenExchange({
    label: "Admin impersonation → session transfer (OBO)",
    audience,
    subjectSub: targetUserId,
    meta: {
      issued_token_type: body.issued_token_type ?? "unknown",
      tokenLength: body.access_token.length,
    },
  })
  return body.access_token
}

// Builds the URL that redeems the Session Transfer Token into a delegated
// browser session for the target user — via our OWN app's /auth/login
// rather than a hand-built /authorize call. handleLogin() forwards arbitrary
// extra query params (session_transfer_token isn't in its internal
// blocklist) straight into the real authorize request, so the SDK generates
// its own PKCE/state/nonce and saves a matching transaction cookie. A
// hand-built /authorize URL can't do that — /auth/callback validates state
// against a transaction cookie that only exists if the request round-tripped
// through the SDK's own /auth/login, so a custom state value there gets
// rejected as InvalidStateError and no session is ever established (this was
// tried first and is why redemption silently left the admin's own session in
// place instead of switching to the target user).
export function buildSessionTransferLoginUrl(
  sessionTransferToken: string,
  returnTo: string,
): string {
  const appBaseUrl = process.env.APP_BASE_URL || "http://localhost:3000"
  const url = new URL(`${appBaseUrl}/auth/login`)
  url.searchParams.set("session_transfer_token", sessionTransferToken)
  url.searchParams.set("returnTo", returnTo)

  console.log("[impersonation] built /auth/login redemption URL:", {
    returnTo,
    hasSessionTransferToken: Boolean(sessionTransferToken),
  })

  return url.toString()
}

// Stashes the transfer token ahead of the /auth/logout redirect (see
// startImpersonation() in app/admin/impersonate/actions.ts) so the static
// redeem page can pick it back up without it ever appearing in a URL that
// Auth0 needs to allowlist.
export async function setPendingRedemptionCookie(
  transferToken: string,
  returnTo: string,
): Promise<void> {
  const cookieStore = await cookies()
  cookieStore.set(PENDING_REDEMPTION_COOKIE, JSON.stringify({ transferToken, returnTo }), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 120,
    path: "/",
  })
  console.log("[impersonation] set pending-redemption cookie:", { returnTo })
}

// Reads and clears the pending redemption cookie. One-time use — the redeem
// page calls this exactly once per logout round trip.
export async function consumePendingRedemptionCookie(): Promise<
  { transferToken: string; returnTo: string } | null
> {
  const cookieStore = await cookies()
  const raw = cookieStore.get(PENDING_REDEMPTION_COOKIE)?.value
  cookieStore.delete(PENDING_REDEMPTION_COOKIE)
  if (!raw) {
    console.error("[impersonation] no pending-redemption cookie found on redeem")
    return null
  }
  try {
    const parsed = JSON.parse(raw) as { transferToken?: string; returnTo?: string }
    if (!parsed.transferToken || !parsed.returnTo) {
      console.error("[impersonation] pending-redemption cookie malformed:", {
        hasTransferToken: Boolean(parsed.transferToken),
        hasReturnTo: Boolean(parsed.returnTo),
      })
      return null
    }
    return { transferToken: parsed.transferToken, returnTo: parsed.returnTo }
  } catch (err) {
    console.error("[impersonation] failed to parse pending-redemption cookie:", err)
    return null
  }
}
