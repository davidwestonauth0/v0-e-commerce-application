import "server-only"
import { getDomain } from "@/lib/auth0"
import { fetchTokenWithDpop } from "@/lib/dpop"
import { bridgeRefreshTokenToSessionUrl } from "@/lib/auth0-session-bridge"

// Login-side counterpart to lib/mcp/signup.ts's passkey *registration* code
// (POST /passkey/register). This is POST /passkey/challenge — the discoverable-
// credential login start: no username, so the browser's Conditional UI can
// surface any passkey already registered for this origin.
// https://auth0.com/docs/api/authentication/passkey/challenge
// Requires the tenant's custom domain — same constraint passkey registration
// already has.

export class PasskeyLoginError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
    this.name = "PasskeyLoginError"
  }
}

function getClientId(): string {
  const clientId = process.env.AUTH0_CLIENT_ID ?? ""
  if (!clientId) throw new PasskeyLoginError("AUTH0_CLIENT_ID is not configured")
  return clientId
}

export interface PasskeyLoginChallenge {
  authSession: string
  authnParamsPublicKey: unknown
}

export async function startPasskeyLogin(): Promise<PasskeyLoginChallenge> {
  const res = await fetch(`https://${getDomain()}/passkey/challenge`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: getClientId(),
      client_secret: process.env.AUTH0_CLIENT_SECRET ?? "",
    }),
  })

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string; error_description?: string }
    throw new PasskeyLoginError(
      err.error_description ?? err.error ?? `Passkey challenge failed (${res.status})`,
      res.status,
    )
  }

  const data = (await res.json()) as { auth_session?: string; authn_params_public_key?: unknown }
  if (!data.auth_session || !data.authn_params_public_key) {
    throw new PasskeyLoginError("Passkey challenge response is missing auth_session or authn_params_public_key")
  }
  return { authSession: data.auth_session, authnParamsPublicKey: data.authn_params_public_key }
}

// Strip non-standard @simplewebauthn fields, same as lib/auth0-myaccount.ts /
// lib/mcp/signup.ts do for their WebAuthn responses.
function normalizeAuthnResponse(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw
  const cred = raw as Record<string, unknown>
  const resp = cred.response as Record<string, unknown> | undefined
  if (!resp || typeof resp !== "object") return raw
  const { publicKey: _pk, publicKeyAlgorithm: _alg, authenticatorData: _ad, ...standardResp } = resp
  return { ...cred, response: standardResp }
}

export async function completePasskeyLogin(options: {
  authSession: string
  authnResponse: unknown
  returnTo: string
}): Promise<string> {
  const res = await fetchTokenWithDpop(`https://${getDomain()}/oauth/token`, {
    grant_type: "urn:okta:params:oauth:grant-type:webauthn",
    client_id: getClientId(),
    client_secret: process.env.AUTH0_CLIENT_SECRET ?? "",
    auth_session: options.authSession,
    authn_response: normalizeAuthnResponse(
      typeof options.authnResponse === "string"
        ? JSON.parse(options.authnResponse)
        : options.authnResponse,
    ),
    scope: "openid profile email offline_access",
  })

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string; error_description?: string }
    throw new PasskeyLoginError(
      err.error_description ?? err.error ?? `Passkey login failed (${res.status})`,
      res.status,
    )
  }

  const tokens = (await res.json()) as { refresh_token?: string }
  if (!tokens.refresh_token) {
    throw new PasskeyLoginError("Passkey login did not return a refresh_token")
  }

  return bridgeRefreshTokenToSessionUrl(tokens.refresh_token, options.returnTo)
}
