import "server-only"
import { getDomain } from "@/lib/auth0"
import { fetchTokenWithDpop } from "@/lib/dpop"
import { bridgeRefreshTokenToSessionUrl } from "@/lib/auth0-session-bridge"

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

// POST /otp/challenge — sends a one-time code to the guest's email.
export async function startOtpChallenge(options: { email: string }): Promise<{ authSession: string }> {
  const res = await fetch(`https://${getDomain()}/otp/challenge`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: getClientId(),
      client_secret: process.env.AUTH0_CLIENT_SECRET ?? "",
      connection: getConnection(),
      email: options.email,
      allow_signup: true,
    }),
  })

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string; error_description?: string }
    throw new OtpSignupError(
      err.error_description ?? err.error ?? `OTP challenge failed (${res.status})`,
      res.status,
    )
  }

  const data = (await res.json()) as { auth_session?: string }
  if (!data.auth_session) {
    throw new OtpSignupError("Missing auth_session in OTP challenge response")
  }
  return { authSession: data.auth_session }
}

// POST /oauth/token with the passwordless OTP grant, then bridges the
// resulting refresh_token into a real nextjs-auth0 session URL.
export async function verifyOtpAndBridgeSession(options: {
  authSession: string
  otp: string
  returnTo: string
}): Promise<string> {
  const res = await fetchTokenWithDpop(`https://${getDomain()}/oauth/token`, {
    grant_type: "http://auth0.com/oauth/grant-type/passwordless/otp",
    client_id: getClientId(),
    client_secret: process.env.AUTH0_CLIENT_SECRET ?? "",
    auth_session: options.authSession,
    otp: options.otp,
    scope: "openid profile email offline_access",
  })

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string; error_description?: string }
    throw new OtpSignupError(
      err.error_description ?? err.error ?? `OTP verification failed (${res.status})`,
      res.status,
    )
  }

  const tokens = (await res.json()) as { refresh_token?: string }
  if (!tokens.refresh_token) {
    throw new OtpSignupError("OTP verification did not return a refresh_token")
  }

  return bridgeRefreshTokenToSessionUrl(tokens.refresh_token, options.returnTo)
}
