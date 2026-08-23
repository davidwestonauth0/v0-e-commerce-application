import { NextRequest, NextResponse } from "next/server"
import { getDomain } from "@/lib/auth0"
import { MCP_AUDIENCE } from "@/lib/mcp/config"
import { AGENT_BRIDGE_STATE_COOKIE } from "@/lib/agent/mcp-client"

// Only allow same-origin relative paths — return_to originates from a query
// param, so an unsanitized value would be an open redirect once the callback
// completes.
function sanitizeReturnTo(value: string | null): string {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/"
  return value
}

// The agent's own client ("Maison Agent") is separate from the one the
// shopper is actually logged into ("Maison") — refresh tokens are bound to
// the client that requested them, so there's no way to get "Maison Agent"
// its own MCP-audience tokens for this shopper except by sending it through
// its own OAuth authorization step. mode=silent rides the shopper's existing
// Auth0 session cookie via prompt=none (hidden iframe); mode=redirect is a
// real, visible top-level navigation the agent can trigger from the chat
// when the silent attempt didn't work.
export async function GET(request: NextRequest) {
  const clientId = process.env.AUTH0_AGENT_CLIENT_ID
  if (!clientId) {
    return new NextResponse("AUTH0_AGENT_CLIENT_ID is not configured", { status: 503 })
  }

  const mode = request.nextUrl.searchParams.get("mode") === "redirect" ? "redirect" : "silent"
  const returnTo = sanitizeReturnTo(request.nextUrl.searchParams.get("return_to"))

  const nonce = crypto.randomUUID()
  const state = `${nonce}.${mode}.${Buffer.from(returnTo, "utf8").toString("base64url")}`

  const appBaseUrl = process.env.APP_BASE_URL || request.nextUrl.origin
  const redirectUri = `${appBaseUrl}/api/auth/agent/mcp-bridge/callback`

  const authorizeUrl = new URL(`https://${getDomain()}/authorize`)
  authorizeUrl.searchParams.set("response_type", "code")
  authorizeUrl.searchParams.set("client_id", clientId)
  authorizeUrl.searchParams.set("redirect_uri", redirectUri)
  authorizeUrl.searchParams.set(
    "scope",
    "openid profile email offline_access products:read orders:read orders:write",
  )
  if (MCP_AUDIENCE) authorizeUrl.searchParams.set("audience", MCP_AUDIENCE)
  authorizeUrl.searchParams.set("state", state)
  authorizeUrl.searchParams.set("correlation_id", crypto.randomUUID())
  if (mode === "silent") authorizeUrl.searchParams.set("prompt", "none")

  const response = NextResponse.redirect(authorizeUrl)
  response.cookies.set(AGENT_BRIDGE_STATE_COOKIE, nonce, {
    httpOnly: true,
    sameSite: "lax",
    maxAge: 300,
    path: "/api/auth/agent/mcp-bridge",
  })
  return response
}
