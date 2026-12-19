import { cookies } from "next/headers"
import { NextResponse } from "next/server"
import { UCP_SERVER_URL } from "@/lib/ucp/config"

export async function POST(request: Request) {
  const body = (await request.json()) as {
    action: "discovery" | "orders" | "checkout"
    payload?: unknown
  }

  if (body.action === "discovery") {
    const [unauthRes, metaRes] = await Promise.all([
      fetch(`${UCP_SERVER_URL}/api/ucp/orders`, { cache: "no-store" }),
      fetch(`${UCP_SERVER_URL}/.well-known/oauth-protected-resource/ucp`, { cache: "no-store" }),
    ])
    return NextResponse.json({
      challenge: {
        status: unauthRes.status,
        wwwAuthenticate: unauthRes.headers.get("www-authenticate"),
        body: await unauthRes.json().catch(() => null),
      },
      metadata: {
        status: metaRes.status,
        body: await metaRes.json().catch(() => null),
      },
    })
  }

  const jar = await cookies()
  const raw = jar.get("ucp_demo_token")?.value
  if (!raw) {
    return NextResponse.json(
      { error: "No active UCP token. Connect via Standard Linking, Streamlined Linking, or Guest M2M first." },
      { status: 401 },
    )
  }

  const { accessToken } = JSON.parse(raw) as { accessToken: string }

  if (body.action === "orders") {
    const res = await fetch(`${UCP_SERVER_URL}/api/ucp/orders`, {
      headers: { Authorization: `Bearer ${accessToken}` },
      cache: "no-store",
    })
    const data = await res.json().catch(() => null)
    return NextResponse.json(
      { status: res.status, wwwAuthenticate: res.headers.get("www-authenticate"), data },
      { status: res.status },
    )
  }

  if (body.action === "checkout") {
    const res = await fetch(`${UCP_SERVER_URL}/api/ucp/checkout`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(body.payload ?? {}),
      cache: "no-store",
    })
    const data = await res.json().catch(() => null)
    return NextResponse.json(
      { status: res.status, wwwAuthenticate: res.headers.get("www-authenticate"), data },
      { status: res.status },
    )
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 })
}
