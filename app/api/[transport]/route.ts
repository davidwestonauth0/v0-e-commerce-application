import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { createMcpHandler, withMcpAuth } from "mcp-handler"

import { auth0Mcp } from "@/lib/mcp/auth0"
import { registerTools } from "@/lib/mcp/register-tools"

// mcp-handler v1+ requires a dynamic [transport] segment so it can route
// /api/mcp (Streamable HTTP), /api/sse, and /api/message to the right handler.
// `basePath: "/api"` tells the handler where the transport segment lives.
const handler = createMcpHandler(
  async (server: McpServer) => {
    registerTools(server)
  },
  {
    serverInfo: {
      name: "MAISON Fashion Store MCP",
      version: "1.0.0",
    },
  },
  {
    basePath: "/api",
    verboseLogs: process.env.NODE_ENV !== "production",
    disableSse: true,
  },
)

const authHandler = withMcpAuth(
  handler,
  async (req, token) => {
    if (!token) return undefined
    const dpopProof = req.headers.get("DPoP")
    if (dpopProof) {
      return auth0Mcp.verify(token, {
        proof: dpopProof,
        httpMethod: req.method,
        httpUrl: req.url,
      })
    }
    return auth0Mcp.verify(token)
  },
  {
    // false — signup tools must be reachable without a token; tools that
    // require specific scopes still protect themselves via requireScopes().
    required: false,
    // Sub-resource path, not the RFC 9728 default — the default is now
    // served by the Poppy SDK option on lib/auth0.ts's Auth0Client
    // (poppy.config), which owns /.well-known/oauth-protected-resource
    // itself and isn't configurable to a different path. See
    // app/.well-known/oauth-protected-resource/mcp/route.ts.
    resourceMetadataPath: "/.well-known/oauth-protected-resource/mcp",
  },
)

export { authHandler as GET, authHandler as POST, authHandler as DELETE }
