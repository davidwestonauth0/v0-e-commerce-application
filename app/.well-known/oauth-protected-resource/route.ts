import { ProtectedResourceMetadataBuilder } from "@auth0/auth0-api-js"

import {
  AUTH0_DOMAIN,
  MCP_RESOURCE_URL,
  MCP_SUPPORTED_SCOPES,
  corsHeaders,
} from "@/lib/mcp/config"

// RFC 9728 - OAuth 2.0 Protected Resource Metadata
export async function GET() {
  const metadata = new ProtectedResourceMetadataBuilder(MCP_RESOURCE_URL, [
    `https://${AUTH0_DOMAIN}/`,
  ])
    .withJwksUri(`https://${AUTH0_DOMAIN}/.well-known/jwks.json`)
    .withScopesSupported([...MCP_SUPPORTED_SCOPES])
    .build()

  return new Response(JSON.stringify(metadata.toJSON()), {
    headers: { ...corsHeaders, "Cache-Control": "public, max-age=3600" },
  })
}

export async function OPTIONS() {
  return new Response(null, { status: 200, headers: corsHeaders })
}
