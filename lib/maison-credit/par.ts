import type { MaisonCreditConfig } from "./config"

export interface ParResponse {
  request_uri: string
  expires_in: number
}

export interface TokenResponse {
  access_token: string
  id_token?: string
  refresh_token?: string
  /** "DPoP" when the access token is bound to a DPoP key (RFC 9449). */
  token_type: string
  expires_in: number
  scope?: string
  /**
   * RFC 9396: when the AS approves the requested authorization_details, it
   * echoes (and may narrow) them in the token response.
   */
  authorization_details?: unknown
}

export type DpopProofBuilder = (nonce?: string) => string

function basicAuth(clientId: string, clientSecret: string): string {
  const raw = `${encodeURIComponent(clientId)}:${encodeURIComponent(clientSecret)}`
  return `Basic ${Buffer.from(raw).toString("base64")}`
}

/**
 * `fetch` wrapper that retries once on `use_dpop_nonce`. Per RFC 9449 §8 the
 * AS may require a server-supplied nonce in the DPoP proof; it advertises
 * the nonce via the `DPoP-Nonce` response header on a 4xx response carrying
 * the `use_dpop_nonce` error. We rebuild a fresh proof with that nonce.
 */
async function fetchWithDpop(
  url: string,
  init: RequestInit,
  buildProof: DpopProofBuilder | null,
): Promise<{ response: Response; bodyText: string }> {
  const baseHeaders = new Headers(init.headers)
  if (buildProof) baseHeaders.set("DPoP", buildProof())

  const first = await fetch(url, { ...init, headers: baseHeaders, cache: "no-store" })
  const firstText = await first.text()

  if (buildProof && !first.ok) {
    const nonce = first.headers.get("DPoP-Nonce")
    const wantsNonce = nonce && /use_dpop_nonce/.test(firstText)
    if (wantsNonce) {
      const retryHeaders = new Headers(init.headers)
      retryHeaders.set("DPoP", buildProof(nonce))
      const retry = await fetch(url, {
        ...init,
        headers: retryHeaders,
        cache: "no-store",
      })
      return { response: retry, bodyText: await retry.text() }
    }
  }

  return { response: first, bodyText: firstText }
}

/**
 * Push the authorization request (RFC 9126) to Maison's own authorization
 * server. Sensitive parameters — notably the RAR `authorization_details`
 * payload describing the purchase — never travel through the user's browser;
 * Maison returns an opaque `request_uri` we hand to the front channel.
 *
 * When `dpopProofBuilder` is provided, RFC 9449 binds the eventual access
 * token to the proof's public key so it can only be used by the holder of
 * the matching private key.
 */
export async function pushAuthorizationRequest(
  config: MaisonCreditConfig,
  params: Record<string, string>,
  dpopProofBuilder: DpopProofBuilder | null,
): Promise<ParResponse> {
  const body = new URLSearchParams(params)
  const { response, bodyText } = await fetchWithDpop(
    config.parEndpoint,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        Authorization: basicAuth(config.clientId, config.clientSecret),
      },
      body,
    },
    dpopProofBuilder,
  )

  if (!response.ok) {
    throw new Error(`Maison Credit PAR ${response.status}: ${bodyText || response.statusText}`)
  }

  let json: ParResponse
  try {
    json = JSON.parse(bodyText) as ParResponse
  } catch {
    throw new Error(`Maison Credit PAR returned non-JSON response: ${bodyText}`)
  }
  if (!json.request_uri) {
    throw new Error("Maison Credit PAR response missing request_uri")
  }
  return json
}

export function buildAuthorizeRedirectUrl(
  config: MaisonCreditConfig,
  requestUri: string,
): string {
  const url = new URL(config.authorizationEndpoint)
  url.searchParams.set("client_id", config.clientId)
  url.searchParams.set("request_uri", requestUri)
  return url.toString()
}

export async function exchangeCodeForToken(
  config: MaisonCreditConfig,
  code: string,
  codeVerifier: string,
  dpopProofBuilder: DpopProofBuilder,
): Promise<TokenResponse> {
  const body = new URLSearchParams({
    grant_type: "authorization_code",
    code,
    redirect_uri: config.redirectUri,
    code_verifier: codeVerifier,
  })

  const { response, bodyText } = await fetchWithDpop(
    config.tokenEndpoint,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "application/json",
        Authorization: basicAuth(config.clientId, config.clientSecret),
      },
      body,
    },
    dpopProofBuilder,
  )

  if (!response.ok) {
    throw new Error(
      `Maison Credit token exchange ${response.status}: ${bodyText || response.statusText}`,
    )
  }
  return JSON.parse(bodyText) as TokenResponse
}
