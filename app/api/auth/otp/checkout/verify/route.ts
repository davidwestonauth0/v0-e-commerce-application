import { NextRequest, NextResponse } from "next/server"
import { verifyOtpAndBridgeSession, OtpSignupError } from "@/lib/auth0-otp-signup"

// Verifies a checkout email-OTP code and immediately establishes a real
// signed-in session via native-to-web SSO — same as
// components/account/email-verification-card.tsx and the post-checkout
// passkey/OTP upsell (guest-passkey-promotion.tsx). No guest order exists
// yet at this point (guest_sid isn't set until submitGuestOrder runs), so
// this returns straight to /checkout rather than routing through
// claim-guest-order — the checkout form just re-renders as a logged-in user.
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
    const redirect_url = await verifyOtpAndBridgeSession({
      authSession: body.auth_session,
      otp: body.otp,
      returnTo: "/checkout",
    })
    return NextResponse.json({ redirect_url })
  } catch (err) {
    const status = err instanceof OtpSignupError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Failed to verify OTP"
    return NextResponse.json({ error: message }, { status })
  }
}
