import { NextRequest, NextResponse } from "next/server"
import { auth0 } from "@/lib/auth0"
import {
  decideConsent,
  MyAccountApiError,
  type ConsentDecision,
} from "@/lib/auth0-myaccount"

async function requireSession() {
  if (!auth0) {
    return { error: NextResponse.json({ error: "Auth0 not configured" }, { status: 503 }) }
  }
  const session = await auth0.getSession()
  if (!session?.user) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  }
  return { session }
}

// POST /api/account/consents/[id]/decide — https://auth0.com/docs/api/myaccount/consents/decide-consent
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { error } = await requireSession()
  if (error) return error

  const { id } = await params
  if (!id) {
    return NextResponse.json({ error: "Missing consent id" }, { status: 400 })
  }

  let body: { decision?: ConsentDecision }
  try {
    body = (await request.json()) as { decision?: ConsentDecision }
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  if (body.decision !== "approve" && body.decision !== "deny") {
    return NextResponse.json(
      { error: 'decision must be "approve" or "deny"' },
      { status: 400 },
    )
  }

  try {
    const data = await decideConsent(id, body.decision)
    return NextResponse.json({ data })
  } catch (err) {
    const status = err instanceof MyAccountApiError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Unknown error"
    return NextResponse.json({ error: message }, { status })
  }
}
