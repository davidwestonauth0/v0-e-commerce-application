import { jwtVerify, createRemoteJWKSet } from "jose"

const AUTH0_DOMAIN = process.env.AUTH0_ISSUER_BASE_URL || ""
const AUTH0_AUDIENCE = process.env.AUTH0_AUDIENCE || ""

// Create JWKS for token verification
const JWKS = createRemoteJWKSet(
  new URL(`${AUTH0_DOMAIN}/.well-known/jwks.json`)
)

export interface TokenPayload {
  sub: string
  aud: string | string[]
  iss: string
  exp: number
  iat: number
  scope?: string
  permissions?: string[]
  azp?: string
  gty?: string
}

export async function verifyAuth0Token(token: string): Promise<TokenPayload> {
  const { payload } = await jwtVerify(token, JWKS, {
    issuer: `${AUTH0_DOMAIN}/`,
    audience: AUTH0_AUDIENCE,
  })
  
  return payload as TokenPayload
}

export function hasScope(payload: TokenPayload, scope: string): boolean {
  if (!payload.scope) return false
  const scopes = payload.scope.split(" ")
  return scopes.includes(scope)
}

export function hasPermission(payload: TokenPayload, permission: string): boolean {
  if (!payload.permissions) return false
  return payload.permissions.includes(permission)
}

export function extractBearerToken(authHeader: string | null): string | null {
  if (!authHeader) return null
  const parts = authHeader.split(" ")
  if (parts.length !== 2 || parts[0] !== "Bearer") return null
  return parts[1]
}
