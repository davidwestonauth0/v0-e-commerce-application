import { NextRequest, NextResponse } from "next/server"
import { cookies } from "next/headers"
import { auth0 } from "@/lib/auth0"
import {
  listConnections,
  listConnectedAccounts,
  initiateConnectedAccount,
  buildConnectUrl,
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

// GET — returns available connections and currently connected accounts
export async function GET() {
  const { error } = await requireSession()
  if (error) return error

  try {
    const [connections, accounts] = await Promise.all([
      listConnections(),
      listConnectedAccounts(),
    ])
    return NextResponse.json({ connections, accounts })
  } catch (err) {
    const status = err instanceof MyAccountApiError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Unknown error"
    return NextResponse.json({ error: message }, { status })
  }
}

// POST — initiates the OAuth connect flow for a given connection.
// Returns connect_uri; stores auth_session + state in a short-lived cookie
// so the callback route can complete the flow.
export async function POST(request: NextRequest) {
  const { error } = await requireSession()
  if (error) return error

  let body: { connection?: string; returnTo?: string }
  try {
    body = (await request.json()) as { connection?: string; returnTo?: string }
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  if (!body.connection) {
    return NextResponse.json({ error: "connection is required" }, { status: 400 })
  }

  // Only ever a same-origin relative path (e.g. back to the order
  // confirmation page a caller like that initiated the connect from) —
  // never follow an absolute/external URL here, since this value is
  // attacker-reachable via the request body and gets used for a redirect.
  const returnTo = body.returnTo?.startsWith("/") ? body.returnTo : undefined

  // Build the callback URI using the most reliable public origin available.
  // Priority: explicit APP_BASE_URL → VERCEL_URL → x-forwarded-host (reverse
  // proxy) → request.nextUrl.origin (last resort, may be internal).
  const forwardedHost = request.headers.get("x-forwarded-host")
  const forwardedProto = request.headers.get("x-forwarded-proto") ?? "https"
  const appBaseUrl =
    process.env.APP_BASE_URL ||
    (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : null) ||
    (forwardedHost ? `${forwardedProto}://${forwardedHost}` : null) ||
    request.nextUrl.origin
  const callbackUri = `${appBaseUrl}/api/account/connected-accounts/callback`
  const state = crypto.randomUUID()

  try {
    const result = await initiateConnectedAccount({
      connection: body.connection,
      redirectUri: callbackUri,
      state,
    })

    // Store auth_session + state + redirectUri in a short-lived httpOnly
    // cookie. The callback route must pass the EXACT same redirectUri to
    // /complete, so we persist it here rather than recomputing.
    const jar = await cookies()
    jar.set(
      "ca_connect_session",
      JSON.stringify({ authSession: result.auth_session, state, redirectUri: callbackUri, returnTo }),
      {
        httpOnly: true,
        secure: process.env.NODE_ENV === "production",
        sameSite: "lax",
        maxAge: result.expires_in ?? 600,
        path: "/",
      },
    )

    return NextResponse.json({ connect_uri: buildConnectUrl(result) })
  } catch (err) {
    const status = err instanceof MyAccountApiError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Unknown error"
    return NextResponse.json({ error: message }, { status })
  }
}
