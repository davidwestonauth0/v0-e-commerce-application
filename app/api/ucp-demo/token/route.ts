import { cookies } from "next/headers"
import { decodeJwt } from "jose"
import { NextResponse } from "next/server"
import { UCP_AUTH0_DOMAIN } from "@/lib/ucp/config"

const AGENT_CLIENT_ID = process.env.UCP_AGENT_CLIENT_ID || ""
const AGENT_CLIENT_SECRET = process.env.UCP_AGENT_CLIENT_SECRET || ""

interface StoredToken {
  accessToken: string
  mode: "standard" | "streamlined" | "guest"
}

function summarizeToken(stored: StoredToken) {
  let claims: Record<string, unknown> = {}
  try {
    claims = decodeJwt(stored.accessToken) as Record<string, unknown>
  } catch {
    claims = { note: "Opaque token (not a JWT)" }
  }
  return {
    connected: true,
    mode: stored.mode,
    claims,
    tokenPreview: `${stored.accessToken.slice(0, 18)}…${stored.accessToken.slice(-10)}`,
  }
}

export async function GET() {
  const jar = await cookies()
  const raw = jar.get("ucp_demo_token")?.value
  if (!raw) {
    return NextResponse.json({ connected: false })
  }
  try {
    const stored = JSON.parse(raw) as StoredToken
    return NextResponse.json(summarizeToken(stored))
  } catch {
    return NextResponse.json({ connected: false })
  }
}

export async function POST(request: Request) {
  if (!AGENT_CLIENT_ID || !AGENT_CLIENT_SECRET || !UCP_AUTH0_DOMAIN) {
    return NextResponse.json(
      { error: "UCP_AGENT_CLIENT_ID, UCP_AGENT_CLIENT_SECRET, and AUTH0_DOMAIN are required." },
      { status: 500 },
    )
  }

  const body = (await request.json()) as {
    mode: "guest" | "streamlined"
    assertion?: string
    intent?: "check" | "get" | "create"
  }

  const tokenUrl = `https://${UCP_AUTH0_DOMAIN}/oauth/token`
  let form: URLSearchParams
  let storedMode: StoredToken["mode"]

  if (body.mode === "guest") {
    storedMode = "guest"
    // No `audience` parameter — resolved via Auth0 Tenant Default Audience
    form = new URLSearchParams({
      grant_type: "client_credentials",
      client_id: AGENT_CLIENT_ID,
      client_secret: AGENT_CLIENT_SECRET,
      scope: "dev.ucp.shopping.checkout:manage",
    })
  } else if (body.mode === "streamlined") {
    if (!body.assertion) {
      return NextResponse.json(
        { error: "A real Google ID token (assertion) is required for Streamlined Linking." },
        { status: 400 },
      )
    }
    storedMode = "streamlined"
    const intent = body.intent ?? "create"
    // Auth0 Google Streamlined Account Linking (RFC 7523 JWT Bearer)
    form = new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      client_id: AGENT_CLIENT_ID,
      client_secret: AGENT_CLIENT_SECRET,
      assertion: body.assertion,
      intent,
      scope: "dev.ucp.shopping.checkout:manage dev.ucp.shopping.order:read",
    })
  } else {
    return NextResponse.json({ error: "Unsupported mode" }, { status: 400 })
  }

  const auth0Res = await fetch(tokenUrl, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
    body: form.toString(),
    cache: "no-store",
  })

  const data = (await auth0Res.json()) as {
    access_token?: string
    token_type?: string
    expires_in?: number
    scope?: string
    error?: string
    error_description?: string
    [key: string]: unknown
  }

  if (!auth0Res.ok) {
    return NextResponse.json(
      { ok: false, status: auth0Res.status, auth0Response: data },
      { status: auth0Res.status },
    )
  }

  // Note: `intent=check` returns account-existence status without issuing an access_token
  if (!data.access_token) {
    return NextResponse.json({ ok: true, status: auth0Res.status, auth0Response: data })
  }

  const stored: StoredToken = { accessToken: data.access_token, mode: storedMode }
  const res = NextResponse.json({
    ok: true,
    status: auth0Res.status,
    auth0Response: {
      token_type: data.token_type,
      expires_in: data.expires_in,
      scope: data.scope,
    },
    session: summarizeToken(stored),
  })

  res.cookies.set("ucp_demo_token", JSON.stringify(stored), {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 3600,
  })
  return res
}

export async function DELETE() {
  const res = NextResponse.json({ connected: false })
  res.cookies.delete("ucp_demo_token")
  return res
}
