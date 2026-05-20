import { discoverAuthorizationServerMetadata } from "@modelcontextprotocol/sdk/client/auth.js"

import { AUTH0_DOMAIN, corsHeaders } from "@/lib/mcp/config"

// Backwards compatibility: some MCP clients (and MCP Inspector) look up the
// authorization server metadata directly at this path. Proxy Auth0's metadata.
export async function GET() {
  try {
    const metadata = await discoverAuthorizationServerMetadata(
      `https://${AUTH0_DOMAIN}`,
    )
    return new Response(JSON.stringify(metadata), {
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
