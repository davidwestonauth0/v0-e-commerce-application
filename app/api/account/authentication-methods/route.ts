import { NextRequest, NextResponse } from "next/server"
import { auth0 } from "@/lib/auth0"
import {
  listAuthenticationMethods,
  deleteAuthenticationMethod,
  MyAccountApiError,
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

export async function GET() {
  const { error } = await requireSession()
  if (error) return error

  try {
    const methods = await listAuthenticationMethods()
    return NextResponse.json({ data: methods })
  } catch (err) {
    const status = err instanceof MyAccountApiError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Unknown error"
    return NextResponse.json({ error: message }, { status })
  }
}

export async function DELETE(request: NextRequest) {
  const { error } = await requireSession()
  if (error) return error

  const id = request.nextUrl.searchParams.get("id")
  if (!id) {
    return NextResponse.json({ error: "Missing id" }, { status: 400 })
  }

  try {
    await deleteAuthenticationMethod(id)
    return new NextResponse(null, { status: 204 })
  } catch (err) {
    const status = err instanceof MyAccountApiError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Unknown error"
    return NextResponse.json({ error: message }, { status })
  }
}
