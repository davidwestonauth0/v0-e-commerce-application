import { NextResponse } from "next/server"

// RFC 9728 - OAuth 2.0 Protected Resource Metadata
export async function GET() {
  const baseUrl = process.env.NEXT_PUBLIC_APP_URL || process.env.VERCEL_URL 
    ? `https://${process.env.VERCEL_URL}` 
    : "http://localhost:3000"
  
  const metadata = {
    resource: `${baseUrl}/api/mcp`,
    authorization_servers: [
      process.env.AUTH0_ISSUER_BASE_URL || "https://your-tenant.auth0.com"
    ],
    bearer_methods_supported: ["header"],
    scopes_supported: [
      "products:read",
      "orders:read",
      "orders:write"
    ],
    resource_documentation: `${baseUrl}/docs/mcp`,
    resource_policy_uri: `${baseUrl}/privacy`,
    resource_tos_uri: `${baseUrl}/terms`,
  }

  return NextResponse.json(metadata, {
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "public, max-age=3600",
    },
  })
}
