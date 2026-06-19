import { NextRequest, NextResponse } from "next/server"
import { startPasskeyRegistration } from "@/lib/mcp/signup"

export async function POST(request: NextRequest) {
  let body: { email?: string; name?: string }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  console.log("[passkey/start] request body:", { email: body.email, name: body.name })

  try {
    const result = await startPasskeyRegistration({
      email: body.email,
      name: body.name,
    })
    console.log("[passkey/start] success, auth_session present:", Boolean(result.auth_session))
    return NextResponse.json({ data: result })
  } catch (err) {
    console.error("[passkey/start] error:", {
      name: err instanceof Error ? err.name : typeof err,
      message: err instanceof Error ? err.message : String(err),
      stack: err instanceof Error ? err.stack : undefined,
    })
    const message = err instanceof Error ? err.message : "Failed to start passkey registration"
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
