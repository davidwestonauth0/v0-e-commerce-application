import "server-only"
import { headers } from "next/headers"
import { decodeJwt } from "jose"
import { getDomain } from "@/lib/auth0"
import { fetchTokenWithDpop } from "@/lib/dpop"
import { bridgeRefreshTokenToSessionUrl } from "@/lib/auth0-session-bridge"
import { markEmailVerified } from "@/lib/auth0-management"
import { syncGuestProfileToAuth0 } from "@/lib/guest-orders"

// Same header-precedence reasoning as lib/admin/impersonation.ts's
// getAdminClientIp(): Vercel sets x-forwarded-for to the real client IP
// directly, but x-vercel-forwarded-for is authoritative if anything else
// sits in front of Vercel and overwrites x-forwarded-for.
async function getRequestClientIp(): Promise<string | null> {
  const h = await headers()
  const raw =
    h.get("x-vercel-forwarded-for") ?? h.get("x-forwarded-for") ?? h.get("x-real-ip")
  return raw?.split(",")[0]?.trim() || null
}

// Early-access flow: verifies a guest's email via a one-time code against
// the *same* database connection normal signups use (not a dedicated
// passwordless connection — see lib/mcp/signup.ts for that, classic flow used
// by the MCP agent tool). https://auth0.com/docs/authenticate/database-connections/auth-api-passwordless-db-connections
// If the email already has an account, this just verifies/logs into it
// instead of creating a new one.

export class OtpSignupError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
    this.name = "OtpSignupError"
  }
}

function getClientId(): string {
  const clientId = process.env.AUTH0_CLIENT_ID ?? ""
  if (!clientId) throw new OtpSignupError("AUTH0_CLIENT_ID is not configured")
  return clientId
}

function getConnection(): string {
  return process.env.AUTH0_DB_CONNECTION || "Username-Password-Authentication"
}

// POST /otp/challenge — sends a one-time code to the given email.
//
// allow_signup controls whether Auth0 creates an account if the email has
// none yet (https://auth0.com/docs/authenticate/database-connections/auth-api-passwordless-db-connections#parameters).
// Callers must choose deliberately: checkout (and the post-checkout
// passkey/OTP account-creation upsert) wants signup — same as the passkey
// path there, an unrecognized guest email becomes a new account. The
// account page's own "verify your email" card must NOT allow signup — it's
// proving ownership of the ALREADY-logged-in user's own email, and silently
// creating a second, unrelated account for that address would be wrong.
export async function startOtpChallenge(options: { email: string; allowSignup: boolean }): Promise<{ authSession: string }> {
  const url = `https://${getDomain()}/otp/challenge`
  const body = {
    client_id: getClientId(),
    client_secret: process.env.AUTH0_CLIENT_SECRET ?? "",
    connection: getConnection(),
    email: options.email,
    allow_signup: options.allowSignup ? "true" : "false",
  }
  const clientIp = await getRequestClientIp()
  console.log("[otp/challenge] POST", url, "body:", JSON.stringify({ ...body, client_secret: body.client_secret ? "<set>" : "<unset>" }), "clientIp:", clientIp)
  console.log("[otp/challenge] allow_signup value being sent:", body.allow_signup, "(requested allowSignup:", options.allowSignup, ")")

  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      // This call is server-to-server (this app's backend, not the user's
      // browser) — without forwarding the real IP, Auth0 attributes the
      // request (rate limiting, tenant logs) to our server's own outbound
      // IP instead of the actual end user, same issue
      // lib/admin/impersonation.ts's auth0-forwarded-for usage addresses
      // for the session-transfer exchange.
      ...(clientIp ? { "auth0-forwarded-for": clientIp } : {}),
    },
    body: JSON.stringify(body),
  })

  const responseText = await res.text()
  console.log("[otp/challenge] response status:", res.status, "body:", responseText)

  const parsed: Record<string, unknown> = (() => {
    try {
      return responseText ? (JSON.parse(responseText) as Record<string, unknown>) : {}
    } catch {
      return {}
    }
  })()

  if (!res.ok) {
    const err = parsed as { error?: string; error_description?: string }
    throw new OtpSignupError(
      err.error_description ?? err.error ?? `OTP challenge failed (${res.status})`,
      res.status,
    )
  }

  const data = parsed as { auth_session?: string }
  if (!data.auth_session) {
    throw new OtpSignupError("Missing auth_session in OTP challenge response")
  }
  return { authSession: data.auth_session }
}

// POST /oauth/token with the passwordless OTP grant, mark the email verified
// (OTP verification is the one flow that actually proves email ownership),
// and return the refresh_token + sub. Used by verifyOtpAndBridgeSession below.
async function exchangeOtp(authSession: string, otp: string): Promise<{ refreshToken: string; sub: string | null }> {
  const clientIp = await getRequestClientIp()
  const requestBody = {
    grant_type: "http://auth0.com/oauth/grant-type/passwordless/otp",
    client_id: getClientId(),
    client_secret: process.env.AUTH0_CLIENT_SECRET ?? "",
    auth_session: authSession,
    otp,
    scope: "openid profile email offline_access",
  }
  console.log(
    "[oauth/token] POST passwordless/otp exchange, body:",
    JSON.stringify({ ...requestBody, client_secret: requestBody.client_secret ? "<set>" : "<unset>" }),
    "clientIp:",
    clientIp,
  )

  const res = await fetchTokenWithDpop(
    `https://${getDomain()}/oauth/token`,
    requestBody,
    // Same reasoning as startOtpChallenge's auth0-forwarded-for — this is
    // also a server-to-server call, so without it Auth0 attributes the
    // token exchange to our server's IP, not the actual end user.
    clientIp ? { "auth0-forwarded-for": clientIp } : undefined,
  )

  const responseText = await res.text()
  // Note: a 400 invalid_request here is ALSO what Auth0 returns for a
  // blocked implicit-signup intent (allow_signup rejected server-side) —
  // it looks identical to a wrong/expired OTP code. error_description is
  // the only way to tell them apart; logged here in full so that's visible.
  console.log("[oauth/token] response status:", res.status, "body:", responseText)

  const parsed: Record<string, unknown> = (() => {
    try {
      return responseText ? (JSON.parse(responseText) as Record<string, unknown>) : {}
    } catch {
      return {}
    }
  })()

  if (!res.ok) {
    const err = parsed as { error?: string; error_description?: string }
    throw new OtpSignupError(
      err.error_description ?? err.error ?? `OTP verification failed (${res.status})`,
      res.status,
    )
  }

  const tokens = parsed as { refresh_token?: string; id_token?: string }
  if (!tokens.refresh_token) {
    throw new OtpSignupError("OTP verification did not return a refresh_token")
  }

  let sub: string | null = null
  if (tokens.id_token) {
    try {
      const claims = decodeJwt(tokens.id_token) as { sub?: string }
      sub = claims.sub ?? null
      if (sub) {
        await markEmailVerified(sub)
      }
    } catch (err) {
      console.error("[otp-signup] failed to decode id_token / mark email verified:", err)
    }
  }

  return { refreshToken: tokens.refresh_token, sub }
}

// Runs the Management API updates (mark email verified, sync guest name/
// address) BEFORE returning the session-transfer redirect — not after, in
// claim-guest-order. The tenant's Post-Login Action reads user_metadata at
// token-issuance time, so writing it after the session-transfer round trip
// has already minted the fresh token means that token misses it until the
// next login.
export async function verifyOtpAndBridgeSession(options: {
  authSession: string
  otp: string
  returnTo: string
  guestSid?: string
}): Promise<string> {
  const { refreshToken, sub } = await exchangeOtp(options.authSession, options.otp)

  if (sub && options.guestSid) {
    try {
      await syncGuestProfileToAuth0(options.guestSid, sub)
    } catch (err) {
      console.error("[otp-signup] failed to sync profile to Auth0:", err)
    }
  }

  return bridgeRefreshTokenToSessionUrl(refreshToken, options.returnTo)
}
