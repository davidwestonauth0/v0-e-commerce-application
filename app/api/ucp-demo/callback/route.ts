import { cookies } from "next/headers"
import { NextResponse } from "next/server"
import { UCP_AUTH0_DOMAIN, UCP_SERVER_URL } from "@/lib/ucp/config"

const AGENT_CLIENT_ID = process.env.UCP_AGENT_CLIENT_ID || ""
const AGENT_CLIENT_SECRET = process.env.UCP_AGENT_CLIENT_SECRET || ""

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const code = searchParams.get("code")
  const state = searchParams.get("state")
  const err = searchParams.get("error")
  const errDesc = searchParams.get("error_description")

  if (err) {
    const dest = new URL("/ucp-demo", UCP_SERVER_URL)
    dest.searchParams.set("error", `${err}: ${errDesc ?? ""}`.trim())
    return NextResponse.redirect(dest.toString())
  }

  const jar = await cookies()
  const expectedState = jar.get("ucp_demo_state")?.value
  const codeVerifier = jar.get("ucp_demo_verifier")?.value

  if (!code || !state || !expectedState || state !== expectedState || !codeVerifier) {
    const dest = new URL("/ucp-demo", UCP_SERVER_URL)
    dest.searchParams.set("error", "Invalid or expired PKCE state.")
    return NextResponse.redirect(dest.toString())
  }

  const tokenRes = await fetch(`https://${UCP_AUTH0_DOMAIN}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: AGENT_CLIENT_ID,
      client_secret: AGENT_CLIENT_SECRET,
      code,
      code_verifier: codeVerifier,
      redirect_uri: `${UCP_SERVER_URL}/api/ucp-demo/callback`,
    }).toString(),
    cache: "no-store",
  })

  const data = (await tokenRes.json()) as {
    access_token?: string
    error?: string
    error_description?: string
  }

  const dest = new URL("/ucp-demo", UCP_SERVER_URL)
  if (!tokenRes.ok || !data.access_token) {
    dest.searchParams.set(
      "error",
      `${data.error ?? "token_error"}: ${data.error_description ?? "Token exchange failed"}`,
    )
    return NextResponse.redirect(dest.toString())
  }

  const res = NextResponse.redirect(dest.toString())
  res.cookies.delete("ucp_demo_state")
  res.cookies.delete("ucp_demo_verifier")
  res.cookies.set(
    "ucp_demo_token",
    JSON.stringify({ accessToken: data.access_token, mode: "standard" }),
    {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      path: "/",
      maxAge: 3600,
    },
  )
  return res
}
