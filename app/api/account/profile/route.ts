import { NextRequest, NextResponse } from "next/server"
import { auth0 } from "@/lib/auth0"
import {
  getProfile,
  updateProfile,
  MyAccountApiError,
  type UpdateProfileInput,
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

export async function GET(request: NextRequest) {
  const { error } = await requireSession()
  if (error) return error

  console.log("[api/account/profile] GET request:", {
    url: request.url,
    headers: Object.fromEntries(request.headers.entries()),
  })

  try {
    const data = await getProfile()
    console.log(
      "[api/account/profile] GET response:",
      JSON.stringify({ status: 200, data }, null, 2),
    )
    return NextResponse.json({ data })
  } catch (err) {
    const status = err instanceof MyAccountApiError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Unknown error"
    console.error("[api/account/profile] GET error:", { status, error: message })
    return NextResponse.json({ error: message }, { status })
  }
}

export async function PATCH(request: NextRequest) {
  const { error } = await requireSession()
  if (error) return error

  let body: UpdateProfileInput
  try {
    body = (await request.json()) as UpdateProfileInput
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  console.log(
    "[api/account/profile] PATCH request:",
    JSON.stringify({ url: request.url, body }, null, 2),
  )

  try {
    const data = await updateProfile(body)
    console.log(
      "[api/account/profile] PATCH response:",
      JSON.stringify({ status: 200, data }, null, 2),
    )
    return NextResponse.json({ data })
  } catch (err) {
    const status = err instanceof MyAccountApiError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Unknown error"
    console.error("[api/account/profile] PATCH error:", {
      status,
      error: message,
      requestBody: body,
    })
    return NextResponse.json({ error: message }, { status })
  }
}
