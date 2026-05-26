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
    const padded = parts[1] + "===".slice((parts[1].length + 3) % 4)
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

const SCOPES = [
  "read:me:authentication_methods",
  "create:me:authentication_methods",
  "update:me:authentication_methods",
  "delete:me:authentication_methods",
].join(" ")

// The My Account API is registered against the tenant's canonical domain
// (e.g. https://your-tenant.eu.auth0.com/me/) even when the app uses a custom
// domain for sign-in. Honour an explicit override; otherwise fall back to the
// issuer domain.
function getAudience(): string {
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

async function getMyAccountToken(): Promise<string> {
  if (!auth0) throw new MyAccountApiError("Auth0 is not configured")
  try {
    const result = await auth0.getAccessToken({
      audience: getAudience(),
      scope: SCOPES,
      refresh: true,
    })
    return result.token
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error"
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
): Promise<Response> {
  const accessToken = await getMyAccountToken()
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

  try {
    return await send()
  } catch (err) {
    // Auth0 may demand a fresh DPoP nonce on the first request. The DPoP
    // handle has now learned the nonce — retry once.
    if (isDPoPNonceError(err)) {
      return await send()
    }
    if (err instanceof WWWAuthenticateChallengeError) {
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
}> {
  try {
    return (await res.clone().json()) as { type?: string; title?: string; detail?: string }
  } catch {
    return {}
  }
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

export type EnrollmentType = "totp" | "passkey"

export interface EnrollResponse {
  id: string
  type: string
  // TOTP-specific
  barcode_uri?: string
  secret?: string
  // Passkey-specific (WebAuthn registration options)
  authn_params_public_key?: unknown
  // Some Auth0 tenants nest WebAuthn options under a different key
  auth_session?: string
  [key: string]: unknown
}

export type VerifyBody =
  | { auth_session?: string; otp_code: string }
  | { auth_session?: string; authn_response: unknown }

export async function enrollAuthenticationMethod(
  input: { type: EnrollmentType; name?: string },
): Promise<EnrollResponse> {
  const res = await callMyAccountApi("/authentication-methods", {
    method: "POST",
    body: JSON.stringify(input),
  })
  if (!res.ok) {
    const body = await readErrorBody(res)
    throw new MyAccountApiError(
      `Failed to enroll authentication method: ${body.detail || res.statusText}`,
      res.status,
    )
  }
  return (await res.json()) as EnrollResponse
}

export async function verifyAuthenticationMethod(
  id: string,
  body: VerifyBody,
): Promise<void> {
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
    })
    throw new MyAccountApiError(
      `Failed to verify authentication method: ${errBody.detail || res.statusText}`,
      res.status,
    )
  }
}
