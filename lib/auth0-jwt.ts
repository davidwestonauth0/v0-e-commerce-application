import { jwtVerify, createRemoteJWKSet, type JWTPayload } from "jose"

const AUTH0_DOMAIN = process.env.AUTH0_ISSUER_BASE_URL || ""
const AUTH0_AUDIENCE = process.env.AUTH0_AUDIENCE || ""

// Lazy JWKS initialization to avoid build-time errors
let jwks: ReturnType<typeof createRemoteJWKSet> | null = null

function getJWKS() {
  if (jwks) return jwks
  
  if (!AUTH0_DOMAIN) {
    throw new Error("AUTH0_ISSUER_BASE_URL environment variable is not configured")
  }
  
  jwks = createRemoteJWKSet(
    new URL(`${AUTH0_DOMAIN}/.well-known/jwks.json`)
  )
  return jwks
}

export interface TokenPayload extends JWTPayload {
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

export const isAuth0JWTConfigured = Boolean(AUTH0_DOMAIN && AUTH0_AUDIENCE)

export async function verifyAuth0Token(token: string): Promise<TokenPayload> {
  if (!isAuth0JWTConfigured) {
    throw new Error("Auth0 JWT verification is not configured")
  }
  
  const { payload } = await jwtVerify(token, getJWKS(), {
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
