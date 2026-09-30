import {
  createHash,
  createPrivateKey,
  generateKeyPairSync,
  randomBytes,
  sign as cryptoSign,
  type JsonWebKey as NodeJsonWebKey,
} from "node:crypto"

/**
 * RFC 9449 (DPoP) helpers for the Maison Credit PAR flow — ported verbatim
 * from v0-veridian's lib/maison-credit/dpop.ts. Deliberately separate from
 * lib/dpop.ts (this repo's OWN existing DPoP helper): that one wraps a
 * single, pre-provisioned Web Crypto keypair (from AUTH0_DPOP_PUBLIC_KEY/
 * PRIVATE_KEY env vars) shared across every Orders API call. This flow
 * needs a fresh, per-checkout-attempt Node-crypto ES256 keypair instead —
 * generated here, carried in the signed flow-state cookie (see state.ts),
 * and reused across the PAR call and the subsequent token exchange for the
 * SAME checkout attempt, exactly like every other retailer using this
 * mechanism (including Veridian) already does.
 *
 * A per-flow ES256 keypair is generated, bound to the authorization request
 * via a DPoP proof on the PAR call, and reused on the token exchange.
 * Auth0 issues the access token with `token_type: "DPoP"` and binds it to
 * the JWK thumbprint of this key, so the token is unusable without the
 * matching private key.
 */

export interface DpopPublicJwk {
  kty: "EC"
  crv: "P-256"
  x: string
  y: string
}

export interface DpopPrivateJwk extends DpopPublicJwk {
  d: string
}

export interface DpopKeypair {
  privateJwk: DpopPrivateJwk
  publicJwk: DpopPublicJwk
  jkt: string
}

export function generateDpopKeypair(): DpopKeypair {
  const { privateKey, publicKey } = generateKeyPairSync("ec", {
    namedCurve: "P-256",
  })
  const privateJwk = privateKey.export({ format: "jwk" }) as DpopPrivateJwk
  const publicJwk = publicKey.export({ format: "jwk" }) as DpopPublicJwk
  return {
    privateJwk,
    publicJwk,
    jkt: jwkThumbprint(publicJwk),
  }
}

/** RFC 7638 JWK thumbprint over EC public-key fields, lex-sorted. */
export function jwkThumbprint(jwk: DpopPublicJwk): string {
  const canonical = JSON.stringify({
    crv: jwk.crv,
    kty: jwk.kty,
    x: jwk.x,
    y: jwk.y,
  })
  return createHash("sha256").update(canonical).digest("base64url")
}

export interface DpopProofClaims {
  /** HTTP method, upper-cased per RFC 9449 §4.2. */
  htm: string
  /** HTTP target URI without query or fragment per RFC 9449 §4.2. */
  htu: string
  /** Access-token hash claim, required when calling a resource server. */
  ath?: string
  /** Server-supplied nonce when the AS returns `use_dpop_nonce`. */
  nonce?: string
}

export function createDpopProof(
  keypair: Pick<DpopKeypair, "privateJwk" | "publicJwk">,
  claims: DpopProofClaims,
): string {
  const header = {
    typ: "dpop+jwt",
    alg: "ES256",
    jwk: keypair.publicJwk,
  }

  const payload: Record<string, unknown> = {
    jti: randomBytes(16).toString("base64url"),
    htm: claims.htm.toUpperCase(),
    htu: stripQueryAndFragment(claims.htu),
    iat: Math.floor(Date.now() / 1000),
  }
  if (claims.ath) payload.ath = claims.ath
  if (claims.nonce) payload.nonce = claims.nonce

  const headerB64 = Buffer.from(JSON.stringify(header)).toString("base64url")
  const payloadB64 = Buffer.from(JSON.stringify(payload)).toString("base64url")
  const signingInput = `${headerB64}.${payloadB64}`

  const privateKey = createPrivateKey({
    key: keypair.privateJwk as unknown as NodeJsonWebKey,
    format: "jwk",
  })
  // ES256 requires raw R||S concatenation, not the DER ASN.1 encoding
  // Node uses by default.
  const signature = cryptoSign("sha256", Buffer.from(signingInput), {
    key: privateKey,
    dsaEncoding: "ieee-p1363",
  })

  return `${signingInput}.${signature.toString("base64url")}`
}

/** RFC 9449 §6.1: ath = base64url(SHA-256(access_token)). */
export function accessTokenHash(accessToken: string): string {
  return createHash("sha256").update(accessToken).digest("base64url")
}

function stripQueryAndFragment(url: string): string {
  const u = new URL(url)
  return `${u.origin}${u.pathname}`
}
