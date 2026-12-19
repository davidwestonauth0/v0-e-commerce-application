import crypto from "node:crypto"
import { NextResponse } from "next/server"
import { UCP_AUTH0_DOMAIN, UCP_SERVER_URL } from "@/lib/ucp/config"

const AGENT_CLIENT_ID = process.env.UCP_AGENT_CLIENT_ID || ""
const SCOPES =
  "openid profile email dev.ucp.shopping.checkout:manage dev.ucp.shopping.order:read"

function base64Url(buf: Buffer): string {
  return buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

export async function GET() {
  if (!AGENT_CLIENT_ID || !UCP_AUTH0_DOMAIN) {
    return NextResponse.json(
      { error: "UCP_AGENT_CLIENT_ID and AUTH0_DOMAIN must be configured." },
      { status: 500 },
    )
  }

  const state = base64Url(crypto.randomBytes(16))
  const codeVerifier = base64Url(crypto.randomBytes(32))
  const codeChallenge = base64Url(crypto.createHash("sha256").update(codeVerifier).digest())
  const redirectUri = `${UCP_SERVER_URL}/api/ucp-demo/callback`

  // Intentionally NO `audience` parameter: Auth0 resolves your UCP Resource Server
  // from the tenant's Default Audience (just like Gemini / UCP platforms do).
  const authorizeUrl = new URL(`https://${UCP_AUTH0_DOMAIN}/authorize`)
  authorizeUrl.searchParams.set("response_type", "code")
  authorizeUrl.searchParams.set("client_id", AGENT_CLIENT_ID)
  authorizeUrl.searchParams.set("redirect_uri", redirectUri)
  authorizeUrl.searchParams.set("scope", SCOPES)
  authorizeUrl.searchParams.set("state", state)
  authorizeUrl.searchParams.set("code_challenge", codeChallenge)
  authorizeUrl.searchParams.set("code_challenge_method", "S256")
  authorizeUrl.searchParams.set("prompt", "consent")

  const res = NextResponse.redirect(authorizeUrl.toString())
  const cookieOpts = {
    httpOnly: true,
    sameSite: "lax" as const,
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 600,
  }
  res.cookies.set("ucp_demo_state", state, cookieOpts)
  res.cookies.set("ucp_demo_verifier", codeVerifier, cookieOpts)
  return res
}
