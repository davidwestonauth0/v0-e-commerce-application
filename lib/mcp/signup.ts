import "server-only"
import { AUTH0_DOMAIN, MCP_AUDIENCE } from "./config"

function getClientId(): string {
  const clientId = process.env.AUTH0_CLIENT_ID ?? ""
  if (!clientId) throw new Error("AUTH0_CLIENT_ID is not configured")
  return clientId
}

function getDomain(): string {
  if (!AUTH0_DOMAIN) throw new Error("Auth0 domain is not configured")
  return AUTH0_DOMAIN
}

export interface TokenResponse {
  access_token: string
  id_token?: string
  refresh_token?: string
  token_type: string
  expires_in: number
  scope?: string
}

export interface PasskeyStartResponse {
  auth_session: string
  // Standard WebAuthn PublicKeyCredentialCreationOptions — must be forwarded
  // to the browser for navigator.credentials.create().
  authn_params_public_key: unknown
}

// POST /passwordless/start — sends an OTP code via email or SMS.
export async function startPasswordlessSignup(options: {
  email?: string
  phone?: string
  connection: "email" | "sms"
}): Promise<void> {
  const { email, phone, connection } = options
  const body: Record<string, string> = {
    client_id: getClientId(),
    connection,
    send: "code",
  }
  if (connection === "email" && email) body.email = email
  if (connection === "sms" && phone) body.phone_number = phone

  const res = await fetch(`https://${getDomain()}/passwordless/start`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as {
      error?: string
      error_description?: string
    }
    throw new Error(
      err.error_description ?? err.error ?? `Passwordless start failed (${res.status})`,
    )
  }
}

// POST /oauth/token with the passwordless OTP grant — verifies the code and
// returns tokens.
export async function verifyPasswordlessOtp(options: {
  email?: string
  phone?: string
  otp: string
  connection: "email" | "sms"
}): Promise<TokenResponse> {
  const { email, phone, otp, connection } = options
  const username = connection === "email" ? email : phone
  if (!username) throw new Error("email or phone is required")

  const body: Record<string, string> = {
    grant_type: "http://auth0.com/oauth/grant-type/passwordless/otp",
    client_id: getClientId(),
    username,
    otp,
    realm: connection,
    scope: "openid profile email",
  }
  if (process.env.AUTH0_CLIENT_SECRET) body.client_secret = process.env.AUTH0_CLIENT_SECRET
  if (MCP_AUDIENCE) body.audience = MCP_AUDIENCE

  const res = await fetch(`https://${getDomain()}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as {
      error?: string
      error_description?: string
    }
    throw new Error(
      err.error_description ?? err.error ?? `OTP verification failed (${res.status})`,
    )
  }

  return res.json() as Promise<TokenResponse>
}

// POST /passkey/register — starts a new-user passkey registration ceremony.
// Returns the WebAuthn creation options that the browser must process with
// navigator.credentials.create(), and an auth_session to pass to
// completePasskeyRegistration once the browser ceremony is done.
export async function startPasskeyRegistration(options: {
  email?: string
  name?: string
}): Promise<PasskeyStartResponse> {
  const body: Record<string, unknown> = { client_id: getClientId() }
  if (process.env.AUTH0_CLIENT_SECRET) body.client_secret = process.env.AUTH0_CLIENT_SECRET
  const profile: Record<string, string> = {}
  if (options.email) profile.email = options.email
  if (options.name) profile.name = options.name
  if (Object.keys(profile).length > 0) body.user_profile = profile

  const url = `https://${getDomain()}/passkey/register`
  console.log("[passkey/register] POST", url, "body:", JSON.stringify(body))

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as {
      error?: string
      error_description?: string
      message?: string
    }
    console.error("[passkey/register] failed:", res.status, JSON.stringify(err))
    throw new Error(
      err.error_description ??
        err.error ??
        err.message ??
        `Passkey registration start failed (${res.status})`,
    )
  }

  const data = await res.json() as PasskeyStartResponse
  console.log("[passkey/register] ok, response keys:", Object.keys(data))
  return data
}

// Strip non-standard @simplewebauthn fields Auth0 rejects (publicKeyAlgorithm,
// publicKey, authenticatorData) — same pattern as lib/auth0-myaccount.ts.
function normalizeAuthnResponse(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw
  const cred = raw as Record<string, unknown>
  const resp = cred.response as Record<string, unknown> | undefined
  if (!resp || typeof resp !== "object") return raw
  const { publicKey: _pk, publicKeyAlgorithm: _alg, authenticatorData: _ad, ...standardResp } = resp
  return { ...cred, response: standardResp }
}

// POST /oauth/token with the WebAuthn passkey grant — exchanges the browser's
// credential response for tokens, completing new-user registration.
export async function completePasskeyRegistration(options: {
  authSession: string
  // The raw object returned by startRegistration() / navigator.credentials.create()
  // — pass it as-is; this function handles serialisation.
  authnResponse: unknown
  scope?: string
}): Promise<TokenResponse> {
  const body: Record<string, unknown> = {
    grant_type: "urn:okta:params:oauth:grant-type:webauthn",
    client_id: getClientId(),
    auth_session: options.authSession,
    authn_response: normalizeAuthnResponse(
      typeof options.authnResponse === "string"
        ? JSON.parse(options.authnResponse)
        : options.authnResponse,
    ),
    scope: options.scope ?? "openid profile email",
  }
  if (process.env.AUTH0_CLIENT_SECRET) body.client_secret = process.env.AUTH0_CLIENT_SECRET
  // Do NOT include audience — Auth0's WebAuthn grant rejects requests that
  // carry a resource indicator, returning invalid_grant / "Invalid passkey".

  const bodyForLog = { ...body, authn_response: "<redacted>", client_secret: body.client_secret ? "<set>" : "<unset>" }
  console.log("[passkey/complete] POST /oauth/token body keys:", bodyForLog)

  const res = await fetch(`https://${getDomain()}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as {
      error?: string
      error_description?: string
    }
    console.error("[passkey/complete] /oauth/token failed:", res.status, JSON.stringify(err))
    throw new Error(
      err.error_description ??
        err.error ??
        `Passkey registration complete failed (${res.status})`,
    )
  }

  return res.json() as Promise<TokenResponse>
}
