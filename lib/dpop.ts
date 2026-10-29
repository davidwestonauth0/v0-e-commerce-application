import {
  importPKCS8,
  importSPKI,
  exportJWK,
  calculateJwkThumbprint,
  SignJWT,
  type JWK,
} from "jose"

const ALG = "ES256"

interface DpopKeyPair {
  privateKey: CryptoKey
  publicKey: CryptoKey
  publicJwk: JWK
  jkt: string
}

let webKeyPair: Promise<DpopKeyPair> | null = null
let mcpKeyPair: Promise<DpopKeyPair> | null = null

async function importKeyPair(
  publicPem: string,
  privatePem: string,
): Promise<DpopKeyPair> {
  const privateKey = await importPKCS8(privatePem, ALG, { extractable: false })
  const publicKey = await importSPKI(publicPem, ALG, { extractable: true })
  const publicJwk = await exportJWK(publicKey)
  publicJwk.alg = ALG
  publicJwk.use = "sig"
  const jkt = await calculateJwkThumbprint(publicJwk)
  return { privateKey, publicKey, publicJwk, jkt }
}

function readPem(varName: string): string | null {
  const raw = process.env[varName]
  if (!raw) return null
  // Allow either literal newlines or escaped \n in env
  return raw.includes("\\n") ? raw.replace(/\\n/g, "\n") : raw
}

export function getWebDpopKeyPair(): Promise<DpopKeyPair> {
  if (!webKeyPair) {
    const pub = readPem("AUTH0_DPOP_PUBLIC_KEY")
    const priv = readPem("AUTH0_DPOP_PRIVATE_KEY")
    if (!pub || !priv) {
      return Promise.reject(
        new Error(
          "AUTH0_DPOP_PUBLIC_KEY and AUTH0_DPOP_PRIVATE_KEY env vars are required (P-256 PEM). Run `node scripts/dpop-keygen.mjs` to generate.",
        ),
      )
    }
    webKeyPair = importKeyPair(pub, priv)
  }
  return webKeyPair
}

export function getMcpDpopKeyPair(): Promise<DpopKeyPair> {
  if (!mcpKeyPair) {
    const pub = readPem("MCP_DPOP_PUBLIC_KEY")
    const priv = readPem("MCP_DPOP_PRIVATE_KEY")
    if (!pub || !priv) {
      return Promise.reject(
        new Error(
          "MCP_DPOP_PUBLIC_KEY and MCP_DPOP_PRIVATE_KEY env vars are required (P-256 PEM). Run `node scripts/dpop-keygen.mjs` to generate.",
        ),
      )
    }
    mcpKeyPair = importKeyPair(pub, priv)
  }
  return mcpKeyPair
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = ""
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

async function accessTokenHash(accessToken: string): Promise<string> {
  const data = new TextEncoder().encode(accessToken)
  const digest = await crypto.subtle.digest("SHA-256", data)
  return base64UrlEncode(new Uint8Array(digest))
}

interface SignProofOptions {
  keyPair: DpopKeyPair
  htm: string
  htu: string
  accessToken?: string
  nonce?: string
}

export async function signDpopProof({
  keyPair,
  htm,
  htu,
  accessToken,
  nonce,
}: SignProofOptions): Promise<string> {
  const payload: Record<string, unknown> = {
    htm: htm.toUpperCase(),
    htu: stripUrlForHtu(htu),
    jti: crypto.randomUUID(),
  }
  if (accessToken) {
    payload.ath = await accessTokenHash(accessToken)
  }
  if (nonce) {
    payload.nonce = nonce
  }
  return new SignJWT(payload)
    .setProtectedHeader({
      alg: ALG,
      typ: "dpop+jwt",
      jwk: keyPair.publicJwk,
    })
    .setIssuedAt()
    .sign(keyPair.privateKey)
}

export function stripUrlForHtu(url: string): string {
  const u = new URL(url)
  u.hash = ""
  u.search = ""
  return u.toString()
}

// POST to a token endpoint with a DPoP proof, retrying once if Auth0 demands
// a nonce (indicated by a DPoP-Nonce response header on the first attempt).
// extraHeaders (e.g. auth0-forwarded-for) are merged in on every attempt.
export async function fetchTokenWithDpop(
  url: string,
  body: Record<string, unknown>,
  extraHeaders?: Record<string, string>,
): Promise<Response> {
  const hasDpopKeys = Boolean(
    process.env.AUTH0_DPOP_PUBLIC_KEY && process.env.AUTH0_DPOP_PRIVATE_KEY,
  )

  const attempt = async (nonce?: string): Promise<Response> => {
    const headers: Record<string, string> = { "Content-Type": "application/json", ...extraHeaders }
    if (hasDpopKeys) {
      const keyPair = await getWebDpopKeyPair()
      headers["DPoP"] = await signDpopProof({ keyPair, htm: "POST", htu: url, nonce })
    }
    return fetch(url, { method: "POST", headers, body: JSON.stringify(body) })
  }

  const res = await attempt()
  if (!res.ok) {
    const nonce = res.headers.get("DPoP-Nonce")
    if (nonce && hasDpopKeys) {
      return attempt(nonce)
    }
  }
  return res
}

export { calculateJwkThumbprint }
export type { DpopKeyPair }
