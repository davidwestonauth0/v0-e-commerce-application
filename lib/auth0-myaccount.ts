import "server-only"
import {
  DPoP,
  protectedResourceRequest,
  isDPoPNonceError,
  WWWAuthenticateChallengeError,
} from "oauth4webapi"
import { auth0, getDomain } from "@/lib/auth0"
import { getWebDpopKeyPair } from "@/lib/dpop"

function describeChallenge(err: WWWAuthenticateChallengeError): string {
  const parts = err.cause.map((c) => {
    const params = Object.entries(c.parameters)
      .map(([k, v]) => `${k}=${JSON.stringify(v)}`)
      .join(", ")
    return params ? `${c.scheme} (${params})` : c.scheme
  })
  return parts.join("; ")
}

function decodeJwtClaims(token: string): Record<string, unknown> | null {
  const parts = token.split(".")
  if (parts.length !== 3) return null
  try {
    const padded = parts + "===".slice((parts.length + 3) % 4)
    const json = Buffer.from(
      padded.replace(/-/g, "+").replace(/_/g, "/"),
      "base64",
    ).toString("utf8")
    return JSON.parse(json) as Record<string, unknown>
  } catch {
    return null
  }
}

export interface AuthenticationMethod {
  id: string
  type: string
  confirmed?: boolean
  created_at?: string
  last_auth_at?: string
  name?: string
  email?: string
  phone_number?: string
  preferred_authentication_method?: string
  authentication_methods?: Array<{ id: string; type: string }>
  [key: string]: unknown
}

export class MyAccountApiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
    this.name = "MyAccountApiError"
  }
}

// Keep these two scope sets separate: the CA scopes are only requested when
// actually calling connected-accounts endpoints. Mixing them into every My
// Account API call would break passkey / TOTP enrollment for users whose
// refresh tokens were issued before CA scopes were consented.
export const AUTH_METHODS_SCOPES = [
  "read:me:authentication_methods",
  "create:me:authentication_methods",
  "update:me:authentication_methods",
  "delete:me:authentication_methods",
].join(" ")

export const CA_SCOPES = [
  "read:me:connected_accounts",
  "create:me:connected_accounts",
  "delete:me:connected_accounts",
].join(" ")

export const PROFILE_SCOPES = ["read:me:profile", "update:me:profile"].join(" ")

// create:me:consents is required by POST /consents/{id}/decide, not just
// GET /consents — https://auth0.com/docs/api/myaccount/consents/decide-consent
export const CONSENTS_SCOPES = ["read:me:consents", "create:me:consents"].join(" ")

// The My Account API is registered against the tenant's canonical domain
// (eg https://your-tenant.eu.auth0.com/me/) even when the app uses a custom
// domain for sign-in. Honour an explicit override; otherwise fall back to the
// issuer domain. Exported so proxy.ts can warm this audience's token cache
// in middleware (see its own comment on why) — AUTH_METHODS_SCOPES/CA_SCOPES
// below are exported alongside it for the same reason.
export function getAudience(): string {
  const override = process.env.AUTH0_MY_ACCOUNT_AUDIENCE
  if (override) return override
  const domain = getDomain()
  if (!domain) throw new MyAccountApiError("Auth0 domain is not configured")
  return `https://${domain}/me/`
}

function getBaseUrl(): string {
  const override = process.env.AUTH0_MY_ACCOUNT_BASE_URL
  if (override) return override.replace(/\/$/, "")
  // Default the base URL to whatever audience host is in use, so the request
  // host matches the resource server identifier the token was minted for.
  try {
    const aud = new URL(getAudience())
    return `${aud.origin}/me/v1`
  } catch {
    const domain = getDomain()
    return `https://${domain}/me/v1`
  }
}

// [refresh] defaults to false — let the SDK's normal token cache serve
// repeat calls for the same (audience, scope) instead of forcing a brand new
// refresh-token exchange every time. /api/debug/authenticated-session passes
// refresh: true explicitly, since that widget's whole point is to show a
// live MRRT exchange happening, not a cached token. Every other caller
// (authentication-methods, connected-accounts, profile, consents) just wants
// a valid token — forcing refresh: true unconditionally here used to mean
// every My Account API call on every page load re-exchanged the refresh
// token, which is what was flooding the tenant log stream with "Successful
// Refresh Token exchange" entries on /account (5+ calls per render, every
// render).
export async function getMyAccountToken(
  scope: string = AUTH_METHODS_SCOPES,
  refresh: boolean = false,
): Promise<string> {
  if (!auth0) throw new MyAccountApiError("Auth0 is not configured")
  try {
    const result = await auth0.getAccessToken({
      audience: getAudience(),
      scope,
      refresh,
    })
    return result.token
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error"
    console.error("[my-account] getMyAccountToken failed", { scope, message })
    throw new MyAccountApiError(
      `Could not obtain My Account API token (${message}). Check that the My Account API is activated and Multi-Resource Refresh Tokens are configured for this application.`
    )
  }
}

// Same shape as lib/api/orders-client.ts: drive oauth4webapi's
// protectedResourceRequest directly with our DPoP key pair instead of relying
// on the SDK fetcher. The SDK only sends DPoP when token_type === "DPoP",
// which Auth0 doesn't always set even when issuing a DPoP-bound token, so the
// fetcher silently downgrades to Bearer and the My Account API rejects it.
async function callMyAccountApi(
  path: string,
  init?: { method?: string; headers?: Record<string, string>; body?: string },
  scope?: string,
  refresh?: boolean,
): Promise<Response> {
  const accessToken = await getMyAccountToken(scope, refresh)
  const keyPair = await getWebDpopKeyPair()
  const dpop = DPoP(
    {} as Parameters<typeof DPoP>[0],
    { publicKey: keyPair.publicKey, privateKey: keyPair.privateKey },
  )

  const url = new URL(`${getBaseUrl()}${path}`)
  const method = init?.method ?? "GET"
  const headers = new Headers(init?.headers)
  if (init?.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json")
  }

  const send = () =>
    protectedResourceRequest(
      accessToken,
      method,
      url,
      headers,
      init?.body,
      { DPoP: dpop },
    )

  // Shared so a WWWAuthenticateChallengeError on the DPoP-nonce retry below
  // gets the same diagnostic logging + MyAccountApiError wrapping as one on
  // the first attempt, instead of escaping as oauth4webapi's raw, generic
  // "server responded with a challenge in the WWW-Authenticate HTTP Header"
  // — which is what reached the UI before this was factored out: the retry's
  // `return await send()` had no catch of its own, so a *second* failure
  // (eg insufficient_scope, once the DPoP nonce itself was no longer the
  // problem) skipped the wrapping logic entirely.
  async function handleChallenge(err: WWWAuthenticateChallengeError): Promise<never> {
    const claims = decodeJwtClaims(accessToken)
    const expectedAud = getAudience()
    const expectedJkt = keyPair.publicJwk
      ? await (await import("jose")).calculateJwkThumbprint(keyPair.publicJwk)
      : null
    const cnf = (claims?.cnf as { jkt?: string } | undefined) ?? undefined
    console.error("[my-account] token rejected", {
      challenge: describeChallenge(err),
      aud: claims?.aud,
      expectedAud,
      scope: claims?.scope,
      cnfJkt: cnf?.jkt ?? null,
      expectedJkt,
      iss: claims?.iss,
      exp: claims?.exp,
    })
    throw new MyAccountApiError(
      `My Account API rejected the token: ${describeChallenge(err)}`,
      err.response.status,
    )
  }

  try {
    return await send()
  } catch (err) {
    // Auth0 may demand a fresh DPoP nonce on the first request. The DPoP
    // handle has now learned the nonce — retry once.
    if (isDPoPNonceError(err)) {
      try {
        return await send()
      } catch (retryErr) {
        if (retryErr instanceof WWWAuthenticateChallengeError) return handleChallenge(retryErr)
        throw retryErr
      }
    }
    if (err instanceof WWWAuthenticateChallengeError) return handleChallenge(err)
    throw err
  }
}

// Auth0 returns this when a social-only user has no enrolled factors and no
// linked database identity. Treat as an empty list rather than an error.
const NO_AUTHENTICATORS_ERROR = "https://auth0.com/api-errors/A0E-400-0001"

async function readErrorBody(res: Response): Promise<{
  type?: string
  title?: string
  detail?: string
  validation_errors?: Array<{ pointer?: string; field?: string; detail?: string }>
}> {
  try {
    return (await res.clone().json()) as {
      type?: string
      title?: string
      detail?: string
      validation_errors?: Array<{ pointer?: string; field?: string; detail?: string }>
    }
  } catch {
    return {}
  }
}

function formatErrorMessage(
  body: Awaited<ReturnType<typeof readErrorBody>>,
  fallback: string,
): string {
  const base = body.detail ?? body.title ?? fallback
  if (Array.isArray(body.validation_errors) && body.validation_errors.length > 0) {
    const details = body.validation_errors
      .map((v) => `${v.pointer ?? v.field ?? "field"}: ${v.detail ?? "invalid"}`)
      .join("; ")
    return `${base} (${details})`
  }
  return base
}

function headersToRecord(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {}
  headers.forEach((value, key) => {
    out[key] = value
  })
  return out
}

export async function listAuthenticationMethods(): Promise<AuthenticationMethod[]> {
  const res = await callMyAccountApi("/authentication-methods")
  if (!res.ok) {
    if (res.status === 400) {
      const body = await readErrorBody(res)
      if (body.type === NO_AUTHENTICATORS_ERROR) {
        return []
      }
    }
    throw new MyAccountApiError(
      `Failed to list authentication methods: ${res.status} ${res.statusText}`,
      res.status,
    )
  }
  const data = (await res.json()) as
    | AuthenticationMethod[]
    | { authentication_methods?: AuthenticationMethod[] }
  return Array.isArray(data) ? data : data.authentication_methods ?? []
}

export async function deleteAuthenticationMethod(id: string): Promise<void> {
  const res = await callMyAccountApi(
    `/authentication-methods/${encodeURIComponent(id)}`,
    { method: "DELETE" },
  )
  if (!res.ok && res.status !== 204) {
    throw new MyAccountApiError(
      `Failed to delete authentication method: ${res.status} ${res.statusText}`,
      res.status,
    )
  }
}

export type EnrollmentType = "totp" | "passkey" | "phone" | "password" | "push-notification"

// Password-specific policy Auth0 returns from the start call — the actual
// new_password (verify step) must satisfy this before Auth0 will confirm it.
export interface PasswordPolicy {
  complexity?: {
    min_length?: number
    character_types?: Array<"uppercase" | "lowercase" | "number" | "special">
    character_type_rule?: "all" | "three_of_four"
  }
  history?: { active?: boolean; size?: number }
  dictionary?: { active?: boolean }
  [key: string]: unknown
}

export interface EnrollResponse {
  id: string
  type: string
  // TOTP-specific
  barcode_uri?: string
  secret?: string
  // Passkey-specific (WebAuthn registration options)
  authn_params_public_key?: unknown
  // Password-specific — the policy new_password must satisfy at verify time
  policy?: PasswordPolicy
  // Some Auth0 tenants nest WebAuthn options under a different key
  auth_session?: string
  [key: string]: unknown
}

export type VerifyBody =
  | { auth_session?: string; otp_code: string }
  | { auth_session?: string; authn_response: unknown }
  | { auth_session?: string; new_password: string }
  // Push notification has no otp_code/new_password/authn_response — just
  // auth_session. Confirmation only succeeds once the user has approved the
  // push on their device (Auth0 Guardian), so callers poll this.
  | { auth_session: string }

export async function enrollAuthenticationMethod(
  input: {
    type: EnrollmentType
    name?: string
    phone_number?: string
    preferred_authentication_method?: "sms" | "voice"
    // Passkey-only. Tells Auth0 to populate excludeCredentials in the
    // WebAuthn creation options with the user's already-enrolled passkeys,
    // so the platform authenticator refuses to silently hand back an
    // existing credential instead of creating a new one. Without it, a user
    // with a passkey already enrolled can get a completion call keyed to a
    // credential Auth0 already knows about — which isn't a fresh enrollment,
    // so Auth0 just reissues a new challenge instead of erroring (200 OK,
    // but with a fresh auth_session/authn_params_public_key again).
    use_exclude_credentials?: boolean
  },
): Promise<EnrollResponse> {
  const res = await callMyAccountApi("/authentication-methods", {
    method: "POST",
    body: JSON.stringify(input),
  })
  if (!res.ok) {
    const body = await readErrorBody(res)
    console.error("[my-account] enrollAuthenticationMethod failed", {
      type: input.type,
      status: res.status,
      statusText: res.statusText,
      errorBody: body,
      validationErrors: JSON.stringify((body as Record<string, unknown>).validation_errors ?? null),
    })
    throw new MyAccountApiError(
      `Failed to enroll authentication method: ${body.detail || res.statusText}`,
      res.status,
    )
  }
  const data = (await res.json()) as EnrollResponse
  console.log("[my-account] enrollAuthenticationMethod response keys:", Object.keys(data))
  // Passkey (and possibly other) creation responses carry no `id` in the
  // body at all — per Auth0's My Account API spec, PasskeyCreationResponse
  // is just {auth_session, authn_params_public_key}. The pending method's id
  // (eg "passkey|new") only comes back in the Location header. Without
  // this, completion has nothing to target /authentication-methods/{id}/verify
  // with, and falls back to re-POSTing the base endpoint — which Auth0
  // doesn't treat as completion; it just reissues a fresh challenge.
  if (!data.id) {
    const location = res.headers.get("location")
    if (location) {
      const pathname = new URL(location, getBaseUrl()).pathname
      const idFromLocation = decodeURIComponent(pathname.split("/").pop() ?? "")
      if (idFromLocation) data.id = idFromLocation
    }
  }
  return data
}

export interface VerifyResponse {
  id?: string
  type?: string
  confirmed?: boolean
  [key: string]: unknown
}

// Passkey completion goes through this same endpoint (type discriminated by
// id, eg "passkey|new") — the base /authentication-methods endpoint has no
// valid completion path; re-POSTing to it just starts a new enrollment
// attempt instead of confirming this one. The route handler
// (app/api/account/authentication-methods/[id]/verify/route.ts) strips
// @simplewebauthn's non-standard response fields before calling this.
//
// Returns the parsed response rather than void — per Auth0's spec the only
// real success signal is a 201 body with confirmed: true. res.ok alone isn't
// sufficient: it's true for ANY 2xx status, and push-notification enrollment
// specifically can respond 2xx before the user has actually approved on
// their device (observed: the very first poll, immediately after starting
// enrollment, already got a non-error response). Treating res.ok as
// "confirmed" made the push dialog close instantly, before there was any
// chance to scan the QR code or approve anything.
export async function verifyAuthenticationMethod(
  id: string,
  body: VerifyBody,
): Promise<VerifyResponse> {
  const res = await callMyAccountApi(
    `/authentication-methods/${encodeURIComponent(id)}/verify`,
    { method: "POST", body: JSON.stringify(body) },
  )
  if (!res.ok && res.status !== 204) {
    const errBody = await readErrorBody(res)
    console.error("[my-account] verify failed", {
      id,
      status: res.status,
      statusText: res.statusText,
      bodyKeys: Object.keys(body),
      errorBody: errBody,
      // Log full validation_errors so we can see which specific field Auth0 rejects.
      validationErrors: JSON.stringify((errBody as Record<string, unknown>).validation_errors ?? null),
    })
    throw new MyAccountApiError(
      `Failed to verify authentication method: ${errBody.detail || res.statusText}`,
      res.status,
    )
  }
  if (res.status === 204) return {}
  try {
    const data = (await res.clone().json()) as VerifyResponse
    console.log("[my-account] verify response:", { id, status: res.status, data })
    return data
  } catch {
    return {}
  }
}

// ── Connected Accounts (Token Vault) ─────────────────────────────────────────

export interface ConnectedAccountsConnection {
  name: string
  strategy: string
  scopes: string[]
}

export interface ConnectedAccount {
  id: string
  connection: string
  access_type: string
  scopes: string[]
  created_at: string
}

export interface InitiateConnectResponse {
  auth_session: string
  // connect_uri is only the BASE URI — the ticket from connect_params must be
  // appended (see buildConnectUrl) to get the actual redirect target.
  // Confirmed against the My Account API schema: omitting it lands on Auth0's
  // generic "One or more validation errors occurred" error page.
  connect_uri: string
  connect_params: { ticket: string }
  expires_in: number
}

// Combines connect_uri + connect_params.ticket into the actual URL to
// redirect the browser to.
export function buildConnectUrl(response: InitiateConnectResponse): string {
  const url = new URL(response.connect_uri)
  url.searchParams.set("ticket", response.connect_params.ticket)
  return url.toString()
}

export interface CompleteConnectResponse {
  id: string
  connection: string
  created_at: string
  scopes: string[]
  access_type: string
}

export async function listConnections(): Promise<ConnectedAccountsConnection[]> {
  const res = await callMyAccountApi("/connected-accounts/connections", undefined, CA_SCOPES)
  if (!res.ok) {
    const body = await readErrorBody(res)
    throw new MyAccountApiError(
      `Failed to list connections: ${body.detail ?? res.statusText}`,
      res.status,
    )
  }
  const data = (await res.json()) as { connections?: ConnectedAccountsConnection[] }
  return data.connections ?? []
}

export async function listConnectedAccounts(
  connection?: string,
): Promise<ConnectedAccount[]> {
  const path = connection
    ? `/connected-accounts/accounts?connection=${encodeURIComponent(connection)}`
    : "/connected-accounts/accounts"
  const res = await callMyAccountApi(path, undefined, CA_SCOPES)
  if (!res.ok) {
    const body = await readErrorBody(res)
    throw new MyAccountApiError(
      `Failed to list connected accounts: ${body.detail ?? res.statusText}`,
      res.status,
    )
  }
  const data = (await res.json()) as { accounts?: ConnectedAccount[] }
  return data.accounts ?? []
}

export async function initiateConnectedAccount(options: {
  connection: string
  redirectUri: string
  state: string
  scopes?: string[]
}): Promise<InitiateConnectResponse> {
  const body: Record<string, unknown> = {
    connection: options.connection,
    redirect_uri: options.redirectUri,
    state: options.state,
  }
  if (options.scopes?.length) body.scopes = options.scopes

  // Diagnostic: confirm what is sent to Auth0. If redirect_uri shows as
  // undefined here, APP_BASE_URL is not set and the origin fallback is
  // returning something unexpected from request.nextUrl.origin.
  console.log("[connected-accounts] initiating connect, body:", JSON.stringify(body))

  const res = await callMyAccountApi("/connected-accounts/connect", {
    method: "POST",
    body: JSON.stringify(body),
  }, CA_SCOPES)
  if (!res.ok) {
    const errBody = await readErrorBody(res)
    throw new MyAccountApiError(
      `Failed to initiate connected account: ${errBody.detail ?? res.statusText}`,
      res.status,
    )
  }
  return res.json() as Promise<InitiateConnectResponse>
}

export async function completeConnectedAccount(options: {
  authSession: string
  connectCode: string
  redirectUri: string
}): Promise<CompleteConnectResponse> {
  const res = await callMyAccountApi("/connected-accounts/complete", {
    method: "POST",
    body: JSON.stringify({
      auth_session: options.authSession,
      connect_code: options.connectCode,
      redirect_uri: options.redirectUri,
    }),
  }, CA_SCOPES)
  if (!res.ok) {
    const errBody = await readErrorBody(res)
    throw new MyAccountApiError(
      `Failed to complete connected account: ${errBody.detail ?? res.statusText}`,
      res.status,
    )
  }
  return res.json() as Promise<CompleteConnectResponse>
}

export async function deleteConnectedAccount(id: string): Promise<void> {
  const res = await callMyAccountApi(
    `/connected-accounts/accounts/${encodeURIComponent(id)}`,
    { method: "DELETE" },
    CA_SCOPES,
  )
  if (!res.ok && res.status !== 204) {
    const body = await readErrorBody(res)
    throw new MyAccountApiError(
      `Failed to delete connected account: ${body.detail ?? res.statusText}`,
      res.status,
    )
  }
}

// ── Profile ───────────────────────────────────────────────────────────────

export interface ProfilePolicyEntry {
  access: "read_write" | "read_only"
  source: "user" | "idp" | "system"
  // Only present when access is "read_only".
  reason?: string
}

// Keyed by RFC 6901 JSON Pointer, eg "/email" — per-field read/write
// eligibility, since a social/enterprise-sourced field (source: "idp") is
// often read-only even though the shape below makes it look editable.
export type ProfilePolicy = Record<string, ProfilePolicyEntry>

export interface Profile {
  given_name?: string
  family_name?: string
  name?: string
  nickname?: string
  picture?: string
  // Read-only here — managed via /me/v1/identifiers, which this app doesn't
  // yet integrate; email/phone/username changes go through the existing
  // Auth0 Universal Login / Management API flows instead.
  email?: string
  email_verified?: boolean
  phone_number?: string
  phone_verified?: boolean
  username?: string
  created_at?: string
  updated_at?: string
  user_id?: string
  profile_policy?: ProfilePolicy
  // "attributes" is a selectable value in ProfileFieldEnum (the `fields`
  // query param) and maps to user_metadata under the "Standard profile +
  // custom attributes" My Account API configuration.
  attributes?: Record<string, unknown>
}

export interface UpdateProfileInput {
  given_name?: string
  family_name?: string
  name?: string
  nickname?: string
  picture?: string
  attributes?: Record<string, unknown>
}

// Every ProfileFieldEnum value, with "attributes" added to the normal
// default set — fields is an inclusion list (include_fields defaults to
// true), so omitting a field here would drop it, not just leave it unset.
const PROFILE_FIELDS = [
  "given_name",
  "family_name",
  "name",
  "nickname",
  "picture",
  "email",
  "email_verified",
  "phone_number",
  "phone_verified",
  "username",
  "attributes",
  "created_at",
  "updated_at",
  "user_id",
  "profile_policy",
].join(",")

// GET /profile — https://auth0.com/docs/api/myaccount/profile/get-profile
export async function getProfile(): Promise<Profile> {
  const path = `/profile?fields=${PROFILE_FIELDS}&include_fields=true`
  const fullUrl = `${getBaseUrl()}${path}`

  console.log(
    "[my-account] getProfile FULL REQUEST:",
    JSON.stringify(
      {
        method: "GET",
        url: fullUrl,
        audience: getAudience(),
        scope: PROFILE_SCOPES,
        headers: {
          Accept: "application/json",
          Authorization: "DPoP <redacted>",
        },
        body: null,
      },
      null,
      2,
    ),
  )

  const res = await callMyAccountApi(path, undefined, PROFILE_SCOPES)
  const rawBody = await res.clone().text()
  let parsedBody: unknown = rawBody
  try {
    parsedBody = rawBody ? JSON.parse(rawBody) : null
  } catch {
    parsedBody = rawBody
  }

  console.log(
    "[my-account] getProfile FULL RESPONSE:",
    JSON.stringify(
      {
        status: res.status,
        statusText: res.statusText,
        headers: headersToRecord(res.headers),
        body: parsedBody,
      },
      null,
      2,
    ),
  )

  if (!res.ok) {
    const body = await readErrorBody(res)
    throw new MyAccountApiError(
      `Failed to get profile: ${formatErrorMessage(body, res.statusText)}`,
      res.status,
    )
  }
  return JSON.parse(rawBody) as Profile
}

// PATCH /profile — https://auth0.com/docs/api/myaccount/profile/patch-profile
export async function updateProfile(input: UpdateProfileInput): Promise<Profile> {
  const path = "/profile"
  const fullUrl = `${getBaseUrl()}${path}`
  const serializedBody = JSON.stringify(input)

  console.log(
    "[my-account] updateProfile FULL REQUEST:",
    JSON.stringify(
      {
        method: "PATCH",
        url: fullUrl,
        audience: getAudience(),
        scope: PROFILE_SCOPES,
        headers: {
          Accept: "application/json",
          "Content-Type": "application/json",
          Authorization: "DPoP <redacted>",
        },
        body: input,
      },
      null,
      2,
    ),
  )

  const res = await callMyAccountApi(
    path,
    { method: "PATCH", body: serializedBody },
    PROFILE_SCOPES,
  )
  const rawBody = await res.clone().text()
  let parsedBody: unknown = rawBody
  try {
    parsedBody = rawBody ? JSON.parse(rawBody) : null
  } catch {
    parsedBody = rawBody
  }

  console.log(
    "[my-account] updateProfile FULL RESPONSE:",
    JSON.stringify(
      {
        status: res.status,
        statusText: res.statusText,
        headers: headersToRecord(res.headers),
        body: parsedBody,
      },
      null,
      2,
    ),
  )

  if (!res.ok) {
    const body = await readErrorBody(res)
    throw new MyAccountApiError(
      `Failed to update profile: ${formatErrorMessage(body, res.statusText)}`,
      res.status,
    )
  }
  return JSON.parse(rawBody) as Profile
}

// ── Consents ──────────────────────────────────────────────────────────────

export interface ConsentDetails {
  binding_message?: string
  audience?: string
  scope?: string[]
  // Rich Authorization Requests (RFC 9396) — intentionally open beyond `type`.
  authorization_details?: Array<{ type: string; [key: string]: unknown }>
}

export interface Consent {
  id: string
  client_id: string
  requested_details: ConsentDetails
  created_at: string
  expires_at: string
  // Only present when the consent was initiated via an MFA push challenge.
  challenge?: string
}

export async function listConsents(): Promise<Consent[]> {
  const res = await callMyAccountApi("/consents", undefined, CONSENTS_SCOPES)
  if (!res.ok) {
    const body = await readErrorBody(res)
    throw new MyAccountApiError(`Failed to list consents: ${body.detail ?? res.statusText}`, res.status)
  }
  const data = (await res.json()) as { consents?: Consent[] }
  return data.consents ?? []
}

// GET /consents/{id} — https://auth0.com/docs/api/myaccount/consents/get-consent
export async function getConsent(consentId: string): Promise<Consent> {
  const path = `/consents/${encodeURIComponent(consentId)}`
  const res = await callMyAccountApi(path, undefined, CONSENTS_SCOPES)
  if (!res.ok) {
    const body = await readErrorBody(res)
    throw new MyAccountApiError(
      `Failed to get consent: ${formatErrorMessage(body, res.statusText)}`,
      res.status,
    )
  }
  return (await res.json()) as Consent
}

export type ConsentDecision = "approve" | "deny"

export interface ConsentDecisionResult {
  consent_id: string
  status: "approved" | "denied"
}

// POST /consents/{id}/decide — https://auth0.com/docs/api/myaccount/consents/decide-consent
// signature/kid (a signed consent payload) and challenge_response (Guardian
// SDK push-notification JWT) are both optional and left unset for now — this
// only covers the plain decision path.
export async function decideConsent(
  consentId: string,
  decision: ConsentDecision,
): Promise<ConsentDecisionResult> {
  const res = await callMyAccountApi(
    `/consents/${encodeURIComponent(consentId)}/decide`,
    { method: "POST", body: JSON.stringify({ decision }) },
    CONSENTS_SCOPES,
  )
  if (!res.ok) {
    const body = await readErrorBody(res)
    throw new MyAccountApiError(
      `Failed to decide consent: ${formatErrorMessage(body, res.statusText)}`,
      res.status,
    )
  }
  const rawBody = await res.text()
  if (!rawBody) {
    return {
      consent_id: consentId,
      status: decision === "approve" ? "approved" : "denied",
    }
  }
  try {
    return JSON.parse(rawBody) as ConsentDecisionResult
  } catch {
    return {
      consent_id: consentId,
      status: decision === "approve" ? "approved" : "denied",
    }
  }
}
