import { NextRequest, NextResponse } from "next/server"
import { startOtpChallenge, OtpSignupError } from "@/lib/auth0-otp-signup"

export async function POST(request: NextRequest) {
  let body: { email?: string; allow_signup?: boolean }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  if (!body.email) {
    return NextResponse.json({ error: "email is required" }, { status: 400 })
  }

  // No default — every caller must say explicitly whether this OTP challenge
  // is allowed to create a new account. The account page's "verify your
  // email" card (an already-logged-in user proving their own address) must
  // pass false; checkout's guest email verification passes true.
  if (typeof body.allow_signup !== "boolean") {
    return NextResponse.json({ error: "allow_signup (boolean) is required" }, { status: 400 })
  }

  try {
    const result = await startOtpChallenge({ email: body.email, allowSignup: body.allow_signup })
    return NextResponse.json({ data: { auth_session: result.authSession } })
  } catch (err) {
    const status = err instanceof OtpSignupError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Failed to start OTP verification"
    return NextResponse.json({ error: message }, { status })
  }
}
