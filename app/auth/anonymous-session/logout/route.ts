import { type NextRequest } from "next/server"
import { auth0 } from "@/lib/auth0"

// POST /auth/anonymous-session/logout
// SDK's default anonymous session logout route — handled by auth0.middleware().
// Needs its own file because app/auth/[auth0]/route.ts only captures a single
// path segment; "anonymous-session/logout" has two.
export async function POST(request: NextRequest) {
  if (!auth0) {
    return new Response("Auth0 not configured", { status: 503 })
  }
  return auth0.middleware(request)
}
