import "server-only"
import { AUTH0_DOMAIN, MCP_AUDIENCE } from "./config"
import { fetchTokenWithDpop } from "@/lib/dpop"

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

export type PasskeyVerificationIdentifier = "email" | "phone"

export interface PasskeyStartResponse {
  auth_session: string
  // Standard WebAuthn PublicKeyCredentialCreationOptions — must be forwarded
  // to the browser for navigator.credentials.create().
  authn_params_public_key: unknown
  // Present only when the connection requires identifier verification on
  // passkey signup (attributes.<id>.signup.verification.active) — Auth0 has
  // already sent a code to each identifier listed here. Collect codes BEFORE
  // calling navigator.credentials.create(), per Auth0's own guidance: failing
  // verification after the passkey is created leaves an orphaned passkey on
  // the user's device for an account that was never created.
  // https://auth0.com/docs/authenticate/passkeys (native passkey signup,
  // identifier verification)
  verification_required?: PasskeyVerificationIdentifier[]
}

// Thrown by completePasskeyRegistration when a verification code was wrong
// but the session is still alive — Auth0's /oauth/token response for this
// case includes a (possibly new) auth_session and the identifiers that still
// need a correct code. Callers must retry with the SAME authn_response
// (don't create a new passkey) and only the corrected codes.
export class PasskeyVerificationRetryableError extends Error {
  constructor(
    message: string,
    readonly authSession: string,
    readonly verificationRequired: PasskeyVerificationIdentifier[],
  ) {
    super(message)
    this.name = "PasskeyVerificationRetryableError"
  }
}

// Thrown when the verification codes were accepted but the tenant also
// requires MFA — the codes don't need re-entering; complete MFA with
// mfaToken instead.
export class PasskeyMfaRequiredError extends Error {
  constructor(message: string, readonly mfaToken: string) {
    super(message)
    this.name = "PasskeyMfaRequiredError"
  }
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

  const res = await fetchTokenWithDpop(`https://${getDomain()}/oauth/token`, body)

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
  const bodyForLog = { ...body, client_secret: body.client_secret ? "<set>" : "<unset>" }
  console.log("[passkey/register] POST", url, "body:", JSON.stringify(bodyForLog))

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
  // — pass it as-is; this function handles serialisation. Reused unchanged
  // across a verification retry — Auth0 ties the credential to the session,
  // not the other way round, so creating a second passkey on retry would
  // leave the first one orphaned on the device.
  authnResponse: unknown
  scope?: string
  // One code per identifier still in verification_required. Omit entirely
  // when the start response had no verification_required — Auth0 rejects a
  // present-but-unexpected verification object the same way it rejects a
  // missing one.
  verification?: Partial<Record<PasskeyVerificationIdentifier, string>>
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
  if (options.verification && Object.keys(options.verification).length > 0) {
    body.verification = options.verification
  }
  if (process.env.AUTH0_CLIENT_SECRET) body.client_secret = process.env.AUTH0_CLIENT_SECRET
  // Do NOT include audience — Auth0's WebAuthn grant rejects requests that
  // carry a resource indicator, returning invalid_grant / "Invalid passkey".

  const bodyForLog = { ...body, authn_response: "<redacted>", client_secret: body.client_secret ? "<set>" : "<unset>" }
  console.log("[passkey/complete] POST /oauth/token body keys:", bodyForLog)

  const res = await fetchTokenWithDpop(`https://${getDomain()}/oauth/token`, body)

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as {
      error?: string
      error_description?: string
      auth_session?: string
      verification_required?: PasskeyVerificationIdentifier[]
      mfa_token?: string
    }
    console.error("[passkey/complete] /oauth/token failed:", res.status, JSON.stringify(err))

    // The one rule from Auth0's docs: an invalid_grant error that still
    // carries auth_session means the signup can be completed — only the
    // listed identifiers' codes were wrong. Anything else (no auth_session,
    // or a different error) is NOT retryable on this session; the caller
    // must restart from startPasskeyRegistration.
    if (err.error === "invalid_grant" && err.auth_session && err.verification_required?.length) {
      throw new PasskeyVerificationRetryableError(
        err.error_description ?? "One or more verification codes were incorrect",
        err.auth_session,
        err.verification_required,
      )
    }
    if (err.error === "mfa_required" && err.mfa_token) {
      throw new PasskeyMfaRequiredError(err.error_description ?? "MFA required", err.mfa_token)
    }
    throw new Error(
      err.error_description ??
        err.error ??
        `Passkey registration complete failed (${res.status})`,
    )
  }

  return res.json() as Promise<TokenResponse>
}
