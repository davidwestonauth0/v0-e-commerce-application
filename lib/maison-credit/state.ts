import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import type { CartItem } from "@/lib/types"
import type { DpopPrivateJwk } from "./dpop"

export const MAISON_CREDIT_STATE_COOKIE = "maison_credit.flow"

export interface MaisonCreditShippingAddress {
  first_name: string
  last_name: string
  address_line1: string
  address_line2?: string
  city: string
  state: string
  postal_code: string
  country: string
}

export interface MaisonCreditFlowState {
  state: string
  nonce: string
  code_verifier: string
  items: CartItem[]
  email: string | null
  shipping_address: MaisonCreditShippingAddress | null
  /** Internal post-callback redirect target (defaults to /order-confirmation). */
  return_to: string
  /** Issued-at (epoch seconds). */
  iat: number
  /**
   * Per-flow DPoP private JWK. The same key proves possession on PAR, on the
   * token endpoint, and on subsequent calls to Maison's resource server, so
   * Auth0 binds the issued access token to this key's thumbprint (RFC 9449).
   * Stored in an HttpOnly, HMAC-signed cookie scoped to /api/maison-credit/*.
   */
  dpop_private_jwk: DpopPrivateJwk
  /** Public JWK thumbprint (RFC 7638), kept for diagnostics / auditing. */
  dpop_jkt: string
}

function getSecret(): string {
  return process.env.AUTH0_SECRET || "a-long-secret-value-for-development-only"
}

function b64url(buf: Buffer | string): string {
  return Buffer.from(buf).toString("base64url")
}

function fromB64url(input: string): Buffer {
  return Buffer.from(input, "base64url")
}

function sign(payload: string): string {
  return createHmac("sha256", getSecret()).update(payload).digest("base64url")
}

export function generateRandom(bytes = 32): string {
  return randomBytes(bytes).toString("base64url")
}

export function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url")
}

export function encodeFlowState(state: MaisonCreditFlowState): string {
  const payload = b64url(JSON.stringify(state))
  return `${payload}.${sign(payload)}`
}

export function decodeFlowState(token: string): MaisonCreditFlowState | null {
  const dot = token.indexOf(".")
  if (dot <= 0) return null
  const payload = token.slice(0, dot)
  const sig = token.slice(dot + 1)
  const expected = sign(payload)
  const a = fromB64url(sig)
  const b = fromB64url(expected)
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null
  try {
    const obj = JSON.parse(fromB64url(payload).toString("utf-8"))
    if (typeof obj?.state !== "string" || typeof obj?.code_verifier !== "string") {
      return null
    }
    return obj as MaisonCreditFlowState
  } catch {
    return null
  }
}

/** Cookie attributes used both when setting and clearing. */
export const MAISON_CREDIT_COOKIE_OPTIONS = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: 60 * 10, // 10 minutes
}
