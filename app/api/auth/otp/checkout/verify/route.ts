import { NextRequest, NextResponse } from "next/server"
import { cookies } from "next/headers"
import { verifyOtpForCheckout, OtpSignupError } from "@/lib/auth0-otp-signup"
import { encodePendingAuth, PENDING_AUTH_COOKIE, PENDING_AUTH_MAX_AGE_SECONDS } from "@/lib/checkout/pending-auth-cookie"

// Verifies a checkout email-OTP code and holds the resulting refresh_token
// (encrypted, short-lived) for app/api/auth/otp/checkout/bridge/route.ts to
// pick up once the order has actually been placed.
export async function POST(request: NextRequest) {
  let body: { auth_session?: string; otp?: string }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  if (!body.auth_session || !body.otp) {
    return NextResponse.json({ error: "auth_session and otp are required" }, { status: 400 })
  }

  try {
    const { refreshToken, sub } = await verifyOtpForCheckout({
      authSession: body.auth_session,
      otp: body.otp,
    })

    const jar = await cookies()
    jar.set(PENDING_AUTH_COOKIE, await encodePendingAuth({ refreshToken, authSub: sub }), {
      httpOnly: true,
      sameSite: "lax",
      maxAge: PENDING_AUTH_MAX_AGE_SECONDS,
      path: "/",
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    const status = err instanceof OtpSignupError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Failed to verify OTP"
    return NextResponse.json({ error: message }, { status })
  }
}
