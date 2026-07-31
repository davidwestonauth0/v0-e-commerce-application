import { NextRequest, NextResponse } from "next/server"
import { auth0, ORDERS_AUDIENCE } from "@/lib/auth0"
import { SESSION_SCOPE } from "@/lib/checkout/prefill"
import { updateUserAddress, ManagementApiError } from "@/lib/auth0-management"

export async function POST(request: NextRequest) {
  if (!auth0) {
    return NextResponse.json({ error: "Auth0 not configured" }, { status: 503 })
  }

  const session = await auth0.getSession()
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  // Re-verify the sensitive scope server-side — the page-level gate is not
  // sufficient on its own, same reasoning as requireScope on the Orders API.
  // No refresh: true here either — see the comment in account/page.tsx.
  let hasStepUpScope = false
  try {
    const result = await auth0.getAccessToken({
      audience: ORDERS_AUDIENCE || undefined,
      scope: `${SESSION_SCOPE} update:address`,
    })
    hasStepUpScope = Boolean(result.scope?.split(" ").includes("update:address"))
  } catch {
    hasStepUpScope = false
  }
  if (!hasStepUpScope) {
    return NextResponse.json({ error: "Missing required scope: update:address" }, { status: 403 })
  }

  let body: { address_line1?: string; city?: string; state?: string; postal_code?: string; country?: string }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  if (!body.address_line1 || !body.city || !body.postal_code || !body.country) {
    return NextResponse.json({ error: "address_line1, city, postal_code and country are required" }, { status: 400 })
  }

  try {
    await updateUserAddress(session.user.sub as string, {
      street: body.address_line1,
      city: body.city,
      county: body.state,
      postcode: body.postal_code,
      country: body.country,
    })
    // The session's ID token claims won't reflect this until a fresh token is
    // issued — bounce through a silent (prompt=none) re-auth so it shows up
    // immediately instead of only after the user's next full login.
    return NextResponse.json({ redirect_url: "/api/account/address/refresh" })
  } catch (err) {
    const status = err instanceof ManagementApiError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Failed to update address"
    return NextResponse.json({ error: message }, { status })
  }
}
