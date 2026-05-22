import { discoverAuthorizationServerMetadata } from "@modelcontextprotocol/sdk/client/auth.js"

import { AUTH0_DOMAIN, MCP_SUPPORTED_SCOPES, corsHeaders } from "@/lib/mcp/config"

// Backwards compatibility: some MCP clients (and MCP Inspector) look up the
// authorization server metadata directly at this path. Proxy Auth0's metadata.
//
// Auth0's stock `scopes_supported` lists both `offline_access` and
// `online_access` (mutually exclusive at request time). Claude.ai's MCP client
// happily requests every scope in that array and Auth0 rejects the resulting
// authorize request with "Scopes 'online_access' and 'offline_access' are
// mutually exclusive." Override the field with the scopes the MCP server
// actually needs, plus `offline_access` for refresh tokens.
export async function GET() {
  try {
    const metadata = await discoverAuthorizationServerMetadata(
      `https://${AUTH0_DOMAIN}`,
    )
    const scopedMetadata = {
      ...metadata,
      scopes_supported: [...MCP_SUPPORTED_SCOPES, "offline_access"],
    }
    return new Response(JSON.stringify(scopedMetadata), {
      headers: { ...corsHeaders, "Cache-Control": "public, max-age=3600" },
    })
  } catch (error) {
    return new Response(
      JSON.stringify({
        error: "discovery_failed",
        message: error instanceof Error ? error.message : "Unknown error",
      }),
      { status: 502, headers: corsHeaders },
    )
  }
}

export async function OPTIONS() {
  return new Response(null, { status: 200, headers: corsHeaders })
}
