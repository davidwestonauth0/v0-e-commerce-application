import { getDomain } from "@/lib/auth0"

/**
 * Maison acting as its own retailer under the Maison Credit mechanism —
 * its own checkout pushes a PAR request to its own tenant's /oauth/par,
 * using its own already-registered AUTH0_CLIENT_ID/SECRET (the same
 * client the rest of this app already authenticates shoppers with), not a
 * separate M2M application. This mirrors what a third-party retailer like
 * Veridian does against Maison's tenant — Maison is simply both the
 * retailer and the authorization server here, so there's no separate
 * MAISON_ISSUER_BASE_URL-style indirection needed; it already knows its
 * own domain via lib/auth0.ts.
 */
export interface MaisonCreditConfig {
  issuer: string
  clientId: string
  clientSecret: string
  scope: string
  audience: string | null
  redirectUri: string
  parEndpoint: string
  authorizationEndpoint: string
  tokenEndpoint: string
}

function trimSlash(url: string): string {
  return url.replace(/\/+$/, "")
}

export function getMaisonCreditConfig(): MaisonCreditConfig | null {
  const domain = getDomain()
  const clientId = process.env.AUTH0_CLIENT_ID || ""
  const clientSecret = process.env.AUTH0_CLIENT_SECRET || ""
  const appBaseUrl = process.env.APP_BASE_URL || "http://localhost:3000"

  if (!domain || !clientId || !clientSecret) return null

  const issuer = `https://${domain}`
  return {
    issuer,
    clientId,
    clientSecret,
    scope: "openid offline_access",
    // The credit facility's own resource server — not ORDERS_AUDIENCE.
    // Veridian's equivalent config (lib/maison-credit/config.ts there)
    // points at this same audience via MAISON_AUDIENCE; here Maison is
    // just also the retailer, so the audience doesn't change.
    audience: process.env.CREDIT_AUDIENCE || null,
    redirectUri: `${trimSlash(appBaseUrl)}/api/maison-credit/callback`,
    parEndpoint: `${issuer}/oauth/par`,
    authorizationEndpoint: `${issuer}/authorize`,
    tokenEndpoint: `${issuer}/oauth/token`,
  }
}

export function isMaisonCreditConfigured(): boolean {
  return getMaisonCreditConfig() !== null
}
