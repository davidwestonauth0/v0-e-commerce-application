import { NextRequest, NextResponse } from "next/server"
import {
  getConnectionConfigStatus,
  setConnectionAuthMethodEnabled,
  setConnectionAttributeIdentifierActive,
  ManagementApiError,
} from "@/lib/auth0-management"

// Backs ConnectionConfigDebug — flips which identifier attributes
// (email/phone/username) and authentication methods (password/passkey) are
// active on the database connection via the Management API. Tenant-wide,
// not user-scoped — same gating as app/api/debug/providers/route.ts.
const ALLOWED = process.env.NEXT_PUBLIC_SHOW_DEBUG_WIDGETS !== "false"

function forbidden() {
  return NextResponse.json({ error: "Connection config toggling is disabled in this environment" }, { status: 404 })
}

export async function GET() {
  if (!ALLOWED) return forbidden()

  try {
    const status = await getConnectionConfigStatus()
    return NextResponse.json({ status, error: null })
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to load connection config"
    return NextResponse.json({ status: null, error: message })
  }
}

export async function POST(request: NextRequest) {
  if (!ALLOWED) return forbidden()

  const body = (await request.json().catch(() => null)) as
    | { target: "authMethod"; method: "password" | "passkey"; enabled: boolean }
    | { target: "attribute"; attribute: "email" | "phone_number" | "username"; active: boolean }
    | null
  if (!body || !("target" in body)) {
    return NextResponse.json({ error: "target is required" }, { status: 400 })
  }

  try {
    let status
    if (body.target === "authMethod") {
      status = await setConnectionAuthMethodEnabled(body.method, body.enabled)
    } else if (body.target === "attribute") {
      status = await setConnectionAttributeIdentifierActive(body.attribute, body.active)
    } else {
      return NextResponse.json({ error: "target must be 'authMethod' or 'attribute'" }, { status: 400 })
    }
    return NextResponse.json({ status, error: null })
  } catch (err) {
    const statusCode = err instanceof ManagementApiError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Failed to update connection config"
    return NextResponse.json({ error: message }, { status: statusCode })
  }
}
