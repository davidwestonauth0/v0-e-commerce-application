import { getDomain } from "@/lib/auth0"

export const UCP_AUTH0_DOMAIN = getDomain()
export const UCP_AUDIENCE = process.env.UCP_AUDIENCE || ""

export const UCP_SERVER_URL =
  process.env.APP_BASE_URL ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000")

export const UCP_RESOURCE_URL = `${UCP_SERVER_URL}/api/ucp`

export const UCP_SUPPORTED_SCOPES = [
  "openid",
  "profile",
  "email",
  "dev.ucp.shopping.checkout:manage",
  "dev.ucp.shopping.cart:manage",
  "dev.ucp.shopping.order:read",
] as const

export const ucpCorsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type",
  "Content-Type": "application/json",
}
