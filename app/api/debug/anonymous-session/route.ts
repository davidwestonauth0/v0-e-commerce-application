import { NextRequest, NextResponse } from "next/server"
import { hkdf } from "@panva/hkdf"
import * as jose from "jose"

// Backs the GuestSessionDebug widget — reads the anonymous session from the
// SDK's encrypted app-domain cookie (auth0_anon) server-side, since the
// cookie is httpOnly and cannot be read from browser JavaScript after the
// migration to the native SDK mechanism (lib/auth0.ts anonymousSession.enabled).
//
// Cookie decryption matches @auth0/nextjs-auth0's own cookie utils:
//   key = hkdf("sha256", AUTH0_SECRET, "", "JWE CEK", 32)
const SHOW_DEBUG_WIDGETS = process.env.NEXT_PUBLIC_SHOW_DEBUG_WIDGETS !== "false"

export async function GET(request: NextRequest) {
  if (!SHOW_DEBUG_WIDGETS) {
    return NextResponse.json({ error: "Debug widgets are disabled" }, { status: 404 })
  }

  const cookieValue = request.cookies.get("auth0_anon")?.value
  if (!cookieValue) {
    return NextResponse.json({ session: null })
  }

  try {
    const secret = process.env.AUTH0_SECRET || "a-long-secret-value-for-development-only"
    const key = await hkdf("sha256", secret, "", "JWE CEK", 32)
    const { payload } = await jose.jwtDecrypt(cookieValue, key, { clockTolerance: 15 })
    const { session_token: _st, ...safe } = payload as Record<string, unknown>
    return NextResponse.json({ session: safe })
  } catch {
    return NextResponse.json({ session: null, error: "Failed to decrypt cookie" })
  }
}
