import {
  jwtVerify,
  createRemoteJWKSet,
  importJWK,
  decodeProtectedHeader,
  decodeJwt,
  calculateJwkThumbprint,
  type JWK,
  type JWTPayload,
} from "jose"

import { getDomain, ORDERS_AUDIENCE } from "@/lib/auth0"
import { stripUrlForHtu } from "@/lib/dpop"

const ISSUER = `https://${getDomain()}/`
const JWKS = createRemoteJWKSet(
  new URL(`https://${getDomain()}/.well-known/jwks.json`),
)

export class OrdersAuthError extends Error {
  constructor(
    public readonly description: string,
    public readonly errorCode: "invalid_token" | "invalid_request" = "invalid_token",
  ) {
    super(description)
    this.name = "OrdersAuthError"
  }

  toResponse(): Response {
    // HTTP header values are ByteString-encoded — any character > 0xFF (e.g.
    // an em dash) makes Response construction throw. The full unicode message
    // still goes in the JSON body; the header gets a sanitised copy.
    const headerSafeDescription = this.description.replace(/[^\x20-\x7e]/g, "?")
    return new Response(
      JSON.stringify({ error: this.errorCode, error_description: this.description }),
      {
        status: 401,
        headers: {
          "Content-Type": "application/json",
          "WWW-Authenticate": `DPoP error="${this.errorCode}", error_description="${headerSafeDescription}"`,
        },
      },
    )
  }
}

export interface OrdersAccess {
  sub: string
  scope: string[]
  clientId?: string
  act?: { sub?: string; client_id?: string }
  payload: JWTPayload
}

// Anti-replay store for DPoP jti claims. In-memory; for multi-instance
// deployments, replace with a shared store (Redis / Supabase row).
const seenJtis = new Map<string, number>()
const JTI_TTL_MS = 5 * 60 * 1000

function rememberJti(jti: string): boolean {
  const now = Date.now()
  for (const [key, expiry] of seenJtis) {
    if (expiry < now) seenJtis.delete(key)
  }
  if (seenJtis.has(jti)) return false
  seenJtis.set(jti, now + JTI_TTL_MS)
  return true
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = ""
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

async function expectedAth(accessToken: string): Promise<string> {
  const data = new TextEncoder().encode(accessToken)
  const digest = await crypto.subtle.digest("SHA-256", data)
  return base64UrlEncode(new Uint8Array(digest))
}

interface DpopHeader {
  typ: string
  alg: string
  jwk: JWK
}

// Verifies a DPoP proof against an access token already confirmed DPoP-bound
// (cnf.jkt present). Split out of verifyOrdersAccess so it can be called only
// for tokens that actually carry cnf — see the DPoP-optionality note there.
async function verifyDpopProof(request: Request, accessToken: string, jkt: string): Promise<void> {
  const dpopHeader = request.headers.get("dpop")
  if (!dpopHeader) {
    throw new OrdersAuthError("Missing DPoP proof header")
  }

  let proofHeader: DpopHeader
  try {
    proofHeader = decodeProtectedHeader(dpopHeader) as unknown as DpopHeader
  } catch {
    throw new OrdersAuthError("DPoP proof header could not be decoded")
  }
  if (proofHeader.typ !== "dpop+jwt") {
    throw new OrdersAuthError("DPoP proof must have typ=dpop+jwt")
  }
  if (proofHeader.alg !== "ES256") {
    throw new OrdersAuthError("DPoP proof alg must be ES256")
  }
  if (!proofHeader.jwk) {
    throw new OrdersAuthError("DPoP proof header missing jwk")
  }

  let proofPayload: JWTPayload
  try {
    const proofKey = await importJWK(proofHeader.jwk, "ES256")
    const result = await jwtVerify(dpopHeader, proofKey, {
      typ: "dpop+jwt",
      algorithms: ["ES256"],
      clockTolerance: 5,
    })
    proofPayload = result.payload
  } catch (err) {
    throw new OrdersAuthError(
      `DPoP proof signature invalid: ${err instanceof Error ? err.message : "unknown error"}`,
    )
  }

  const htm = (proofPayload.htm as string | undefined)?.toUpperCase()
  if (htm !== request.method.toUpperCase()) {
    throw new OrdersAuthError("DPoP htm does not match request method")
  }

  const expectedHtu = stripUrlForHtu(request.url)
  if (proofPayload.htu !== expectedHtu) {
    throw new OrdersAuthError("DPoP htu does not match request URL")
  }

  const iat = proofPayload.iat as number | undefined
  if (typeof iat !== "number" || Math.abs(Date.now() / 1000 - iat) > 60) {
    throw new OrdersAuthError("DPoP iat outside acceptable window")
  }

  const jti = proofPayload.jti as string | undefined
  if (!jti || !rememberJti(jti)) {
    throw new OrdersAuthError("DPoP jti is missing or has been replayed")
  }

  const expectedAthValue = await expectedAth(accessToken)
  if (proofPayload.ath !== expectedAthValue) {
    throw new OrdersAuthError("DPoP ath does not match access token hash")
  }

  const proofJkt = await calculateJwkThumbprint(proofHeader.jwk)
  if (proofJkt !== jkt) {
    throw new OrdersAuthError("DPoP key thumbprint does not match access token cnf.jkt")
  }
}

export async function verifyOrdersAccess(request: Request): Promise<OrdersAccess> {
  if (!ORDERS_AUDIENCE) {
    throw new OrdersAuthError("Orders audience is not configured", "invalid_request")
  }

  const authHeader = request.headers.get("authorization") ?? ""
  const match = authHeader.match(/^(DPoP|Bearer)\s+(.+)$/i)
  if (!match) {
    const receivedScheme = authHeader.split(/\s+/)[0] || "(none)"
    throw new OrdersAuthError(
      `Authorization header must be 'DPoP <token>' or 'Bearer <token>' (got: ${receivedScheme})`,
    )
  }
  const accessToken = match[2].trim()

  // Verify the access token (signature, issuer, audience) — same regardless
  // of whether it turns out to be DPoP-bound.
  let accessPayload: JWTPayload
  try {
    const result = await jwtVerify(accessToken, JWKS, {
      issuer: ISSUER,
      audience: ORDERS_AUDIENCE,
      algorithms: ["RS256"],
    })
    accessPayload = result.payload
  } catch (err) {
    throw new OrdersAuthError(
      `Access token validation failed: ${err instanceof Error ? err.message : "unknown error"}`,
    )
  }

  if (typeof accessPayload.sub !== "string") {
    throw new OrdersAuthError("Access token missing sub claim")
  }

  // DPoP binding is opt-in per RFC 9449 — whether it's required is a property
  // of the token itself (cnf.jkt), not of which Authorization scheme the
  // caller happened to send. Every token-minting path in this app requests a
  // DPoP-bound token except the CIBA async-authorization flow (the SDK never
  // presents a DPoP proof on its /oauth/token polling, so tokens it mints
  // carry no cnf claim) — so in practice this only relaxes enforcement for
  // CIBA-issued tokens. Tokens that *are* DPoP-bound still go through the
  // full proof verification below, unconditionally — nothing about their
  // security is weakened.
  const cnf = accessPayload.cnf as { jkt?: string } | undefined
  if (cnf?.jkt) {
    await verifyDpopProof(request, accessToken, cnf.jkt)
  }

  const scope =
    typeof accessPayload.scope === "string"
      ? accessPayload.scope.split(" ").filter(Boolean)
      : []

  return {
    sub: accessPayload.sub,
    scope,
    clientId:
      (accessPayload.client_id as string | undefined) ??
      (accessPayload.azp as string | undefined),
    act: accessPayload.act as OrdersAccess["act"],
    payload: accessPayload,
  }
}

export function requireScope(access: OrdersAccess, scope: string): void {
  if (!access.scope.includes(scope)) {
    throw new OrdersAuthError(
      `Missing required scope: ${scope}`,
      "invalid_request",
    )
  }
}

// Convenience: returns the verified access object, or a Response (401) on failure.
export async function tryVerifyOrdersAccess(
  request: Request,
): Promise<OrdersAccess | Response> {
  try {
    return await verifyOrdersAccess(request)
  } catch (err) {
    if (err instanceof OrdersAuthError) return err.toResponse()
    return new OrdersAuthError(
      err instanceof Error ? err.message : "Unknown auth error",
    ).toResponse()
  }
}

// Re-exports for downstream debugging (not strictly required at runtime).
export { decodeJwt }
