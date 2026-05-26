import { NextRequest, NextResponse } from "next/server"
import { auth0 } from "@/lib/auth0"
import {
  verifyAuthenticationMethod,
  MyAccountApiError,
  type VerifyBody,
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

export async function POST(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { error } = await requireSession()
  if (error) return error

  const { id } = await ctx.params
  if (!id) {
    return NextResponse.json({ error: "Missing id" }, { status: 400 })
  }

  let body: VerifyBody
  try {
    body = (await request.json()) as VerifyBody
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  try {
    await verifyAuthenticationMethod(id, body)
    return new NextResponse(null, { status: 204 })
  } catch (err) {
    const status = err instanceof MyAccountApiError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Unknown error"
    return NextResponse.json({ error: message }, { status })
  }
}
