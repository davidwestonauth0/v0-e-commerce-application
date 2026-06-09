import { NextRequest, NextResponse } from "next/server"
import { cookies } from "next/headers"
import { auth0 } from "@/lib/auth0"
import {
  listConnections,
  listConnectedAccounts,
  initiateConnectedAccount,
  MyAccountApiError,
} from "@/lib/auth0-myaccount"

const APP_BASE_URL =
  process.env.APP_BASE_URL ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000")

const CALLBACK_URI = `${APP_BASE_URL}/api/account/connected-accounts/callback`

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

  let body: { connection?: string }
  try {
    body = (await request.json()) as { connection?: string }
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  if (!body.connection) {
    return NextResponse.json({ error: "connection is required" }, { status: 400 })
  }

  const state = crypto.randomUUID()

  try {
    const result = await initiateConnectedAccount({
      connection: body.connection,
      redirectUri: CALLBACK_URI,
      state,
    })

    // Store auth_session + state in a short-lived httpOnly cookie so the
    // callback route can read them after the OAuth redirect returns.
    const jar = await cookies()
    jar.set("ca_connect_session", JSON.stringify({ authSession: result.auth_session, state }), {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: result.expires_in ?? 600,
      path: "/",
    })

    return NextResponse.json({ connect_uri: result.connect_uri })
  } catch (err) {
    const status = err instanceof MyAccountApiError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Unknown error"
    return NextResponse.json({ error: message }, { status })
  }
}
