import { Auth0Client } from "@auth0/nextjs-auth0/server"
import { NextResponse } from "next/server"

// Extract domain from AUTH0_ISSUER_BASE_URL (removes https:// prefix)
export function getDomain(): string {
  const issuerUrl = process.env.AUTH0_ISSUER_BASE_URL || process.env.AUTH0_DOMAIN || ''
  // Remove protocol if present
  return issuerUrl.replace(/^https?:\/\//, '')
}

// Only create client if required env vars are present
const domain = getDomain()
const clientId = process.env.AUTH0_CLIENT_ID || ''
const clientSecret = process.env.AUTH0_CLIENT_SECRET || ''
const appBaseUrl = process.env.APP_BASE_URL || 'http://localhost:3000'
const secret = process.env.AUTH0_SECRET || 'a-long-secret-value-for-development-only'

// Check if Auth0 is configured
export const isAuth0Configured = Boolean(domain && clientId && clientSecret)

// Default audience for the web app: the Orders API.
// Falls back to the legacy AUTH0_AUDIENCE for backwards compat with deployments
// that haven't been re-pointed at https://maison/api yet.
export const ORDERS_AUDIENCE =
  process.env.ORDERS_AUDIENCE || process.env.AUTH0_AUDIENCE || ""

// Use DPoP-bound tokens whenever the keypair env vars are present.
// The SDK auto-loads AUTH0_DPOP_PUBLIC_KEY / AUTH0_DPOP_PRIVATE_KEY from env.
const useDPoP = Boolean(
  process.env.AUTH0_DPOP_PUBLIC_KEY && process.env.AUTH0_DPOP_PRIVATE_KEY,
)

// Create a mock or real Auth0 client
export const auth0 = isAuth0Configured
  ? new Auth0Client({
      domain,
      clientId,
      clientSecret,
      appBaseUrl,
      secret,
      useDPoP,
      authorizationParameters: {
        audience: ORDERS_AUDIENCE || undefined,
        scope: "openid profile email offline_access",
      },
      async onCallback(error, ctx) {
        const base = ctx.appBaseUrl || appBaseUrl
        if (error) {
          const params = new URLSearchParams()
          // OAuth2Error shape: { code, message }. Other SdkErrors expose code + message too.
          // The /auth/error page reads `error` and `error_description` from the query.
          if (error.code) params.set("error", error.code)
          if (error.message) params.set("error_description", error.message)
          // Auth0 sometimes attaches a tracking id on the underlying cause.
          const cause = (error as { cause?: { tracking?: string } }).cause
          if (cause?.tracking) params.set("tracking", cause.tracking)
          return NextResponse.redirect(new URL(`/auth/error?${params}`, base))
        }
        return NextResponse.redirect(new URL(ctx.returnTo || "/", base))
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
