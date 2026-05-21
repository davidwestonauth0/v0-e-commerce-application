export const AUTH0_DOMAIN = (
  process.env.AUTH0_ISSUER_BASE_URL ||
  process.env.AUTH0_DOMAIN ||
  ""
)
  .replace(/^https?:\/\//, "")
  .replace(/\/$/, "")

export const AUTH0_AUDIENCE = process.env.AUTH0_AUDIENCE || ""

// Audience for the MCP API. Falls back to AUTH0_AUDIENCE for older deployments
// that haven't been re-pointed yet, but new code should use MCP_AUDIENCE.
export const MCP_AUDIENCE =
  process.env.MCP_AUDIENCE || process.env.AUTH0_AUDIENCE || ""

export const MCP_SERVER_URL =
  process.env.MCP_SERVER_URL ||
  process.env.AUTH0_BASE_URL ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000")

export const MCP_RESOURCE_URL = `${MCP_SERVER_URL}/api/mcp`

export const MCP_SUPPORTED_SCOPES = [
  "openid",
  "profile",
  "email",
  "products:read",
  "orders:read",
  "orders:write",
] as const

export const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, mcp-protocol-version",
  "Content-Type": "application/json",
}

export const isMcpAuthConfigured = Boolean(AUTH0_DOMAIN && MCP_AUDIENCE)
