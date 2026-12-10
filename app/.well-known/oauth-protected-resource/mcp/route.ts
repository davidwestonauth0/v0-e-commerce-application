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

  const body = {
    ...metadata.toJSON(),
    dpop_signing_alg_values_supported: ["ES256"],
    dpop_bound_access_tokens_required: false,
  }

  return new Response(JSON.stringify(body), {
    headers: { ...corsHeaders, "Cache-Control": "public, max-age=3600" },
  })
}

export async function OPTIONS() {
  return new Response(null, { status: 200, headers: corsHeaders })
}
