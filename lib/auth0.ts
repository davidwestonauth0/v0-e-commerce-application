import { Auth0Client } from "@auth0/nextjs-auth0/server"

// Extract domain from AUTH0_ISSUER_BASE_URL (removes https:// prefix)
function getDomain(): string {
  const issuerUrl = process.env.AUTH0_ISSUER_BASE_URL || process.env.AUTH0_DOMAIN || ''
  // Remove protocol if present
  return issuerUrl.replace(/^https?:\/\//, '')
}

// Only create client if required env vars are present
const domain = getDomain()
const clientId = process.env.AUTH0_CLIENT_ID || ''
const clientSecret = process.env.AUTH0_CLIENT_SECRET || ''
const appBaseUrl = process.env.AUTH0_BASE_URL || 'http://localhost:3000'
const secret = process.env.AUTH0_SECRET || 'a-long-secret-value-for-development-only'

// Check if Auth0 is configured
export const isAuth0Configured = Boolean(domain && clientId && clientSecret)

// Create a mock or real Auth0 client
export const auth0 = isAuth0Configured 
  ? new Auth0Client({
      domain,
      clientId,
      clientSecret,
      appBaseUrl,
      secret,
      authorizationParameters: {
        audience: process.env.AUTH0_AUDIENCE,
      },
    })
  : null

// Helper to get user safely
export async function getUser() {
  if (!auth0) return null
  try {
    const session = await auth0.getSession()
    return session?.user || null
  } catch {
    return null
  }
}
