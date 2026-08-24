import { NextRequest, NextResponse } from "next/server"
import { getDomain } from "@/lib/auth0"
import { fetchTokenWithDpop } from "@/lib/dpop"
import { AGENT_BRIDGE_STATE_COOKIE, AGENT_MCP_ACCESS_COOKIE } from "@/lib/agent/mcp-client"
import { logAgentClaims } from "@/lib/agent/debug-claims"

function sanitizeReturnTo(value: string): string {
  if (!value.startsWith("/") || value.startsWith("//")) return "/"
  return value
}

function silentResultPage(ok: boolean): NextResponse {
  const html = `<!doctype html><script>window.parent && window.parent.postMessage({type:"agent-mcp-bridge",ok:${ok}}, window.location.origin);</script>`
  return new NextResponse(html, { headers: { "Content-Type": "text/html" } })
}

function failureResponse(isSilent: boolean, returnTo: string, origin: string): NextResponse {
  if (isSilent) return silentResultPage(false)
  const url = new URL(returnTo, origin)
  url.searchParams.set("agent_bridge", "failed")
  return NextResponse.redirect(url)
}

function clearStateCookie(res: NextResponse): NextResponse {
  res.cookies.set(AGENT_BRIDGE_STATE_COOKIE, "", { path: "/api/auth/agent/mcp-bridge", maxAge: 0 })
  return res
}

// Exchanges the authorization code Auth0 just issued to "Maison Agent" for
// tokens. Stores the access token itself (not a refresh token — Auth0
// doesn't issue one for this agent-linked client despite offline_access
// being requested and allowed; see the comment in lib/agent/mcp-client.ts),
// cookie maxAge matching its own expiry so it just disappears when it
// expires rather than needing active revocation. Handles both the
// hidden-iframe (mode=silent) and visible top-level (mode=redirect) callers
// started by ../start/route.ts.
export async function GET(request: NextRequest) {
  const { searchParams } = request.nextUrl
  const code = searchParams.get("code")
  const state = searchParams.get("state") ?? ""
  const authError = searchParams.get("error")

  const [nonce, mode, returnToB64] = state.split(".")
  const isSilent = mode !== "redirect"
  const returnTo = returnToB64
    ? sanitizeReturnTo(Buffer.from(returnToB64, "base64url").toString("utf8"))
    : "/"

  const stateCookie = request.cookies.get(AGENT_BRIDGE_STATE_COOKIE)?.value

  if (authError || !code || !stateCookie || stateCookie !== nonce) {
    console.error("[agent/mcp-bridge/callback] rejected before token exchange:", {
      authError,
      hasCode: Boolean(code),
      hasStateCookie: Boolean(stateCookie),
      stateMatches: stateCookie === nonce,
    })
    return clearStateCookie(failureResponse(isSilent, returnTo, request.nextUrl.origin))
  }

  const clientId = process.env.AUTH0_AGENT_CLIENT_ID ?? ""
  const clientSecret = process.env.AUTH0_AGENT_CLIENT_SECRET ?? ""
  const appBaseUrl = process.env.APP_BASE_URL || request.nextUrl.origin
  const redirectUri = `${appBaseUrl}/api/auth/agent/mcp-bridge/callback`

  console.log("[agent/mcp-bridge/callback] code exchange request:", {
    tokenUrl: `https://${getDomain()}/oauth/token`,
    grant_type: "authorization_code",
    client_id: clientId,
    redirect_uri: redirectUri,
    // offline_access is what actually requests a refresh_token — confirm
    // it's present on the *original* /authorize scope (start/route.ts), since
    // this exchange itself has no scope param of its own to influence that.
  })

  const tokenRes = await fetchTokenWithDpop(`https://${getDomain()}/oauth/token`, {
    grant_type: "authorization_code",
    client_id: clientId,
    client_secret: clientSecret,
    code,
    redirect_uri: redirectUri,
  })

  if (!tokenRes.ok) {
    const err = await tokenRes.text().catch(() => "")
    console.error("[agent/mcp-bridge/callback] token exchange failed:", tokenRes.status, err, {
      redirectUri,
      clientId,
    })
    return clearStateCookie(failureResponse(isSilent, returnTo, request.nextUrl.origin))
  }

  const body = (await tokenRes.json()) as {
    access_token?: string
    refresh_token?: string
    expires_in?: number
    scope?: string
    token_type?: string
  }
  // Full response shape (tokens truncated) — the fields that determine
  // whether a refresh_token was issued at all: granted `scope` (must include
  // offline_access), `token_type`, and whether refresh_token is present.
  console.log("[agent/mcp-bridge/callback] code exchange response:", {
    status: tokenRes.status,
    token_type: body.token_type,
    scope: body.scope ?? "(not returned)",
    expires_in: body.expires_in,
    has_access_token: Boolean(body.access_token),
    has_refresh_token: Boolean(body.refresh_token),
    access_token_preview: body.access_token
      ? `${body.access_token.slice(0, 12)}...`
      : undefined,
  })
  if (!body.access_token) {
    console.error("[agent/mcp-bridge/callback] token response had no access_token:", body)
    return clearStateCookie(failureResponse(isSilent, returnTo, request.nextUrl.origin))
  }
  logAgentClaims("hop 1 mint — mcp-bridge/callback (Maison Agent)", body.access_token)

  const successUrl = new URL(returnTo, request.nextUrl.origin)
  successUrl.searchParams.set("agent_bridge", "done")
  const res = isSilent ? silentResultPage(true) : NextResponse.redirect(successUrl)

  res.cookies.set(AGENT_MCP_ACCESS_COOKIE, body.access_token, {
    httpOnly: true,
    sameSite: "lax",
    maxAge: body.expires_in ?? 3600,
    path: "/",
  })
  return clearStateCookie(res)
}
