import { NextRequest, NextResponse } from "next/server"
import { auth0 } from "@/lib/auth0"
import { getConsent, MyAccountApiError } from "@/lib/auth0-myaccount"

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

// GET /api/account/consents/[id] — https://auth0.com/docs/api/myaccount/consents/get-consent
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { error } = await requireSession()
  if (error) return error

  const { id } = await params
  if (!id) {
    return NextResponse.json({ error: "Missing consent id" }, { status: 400 })
  }

  try {
    const data = await getConsent(id)
    return NextResponse.json({ data })
  } catch (err) {
    const status = err instanceof MyAccountApiError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Unknown error"
    return NextResponse.json({ error: message }, { status })
  }
}
