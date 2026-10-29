import { NextRequest, NextResponse } from "next/server"
import { cookies } from "next/headers"
import { bridgeRefreshTokenToSessionUrl, SessionBridgeError } from "@/lib/auth0-session-bridge"
import { syncGuestProfileToAuth0 } from "@/lib/guest-orders"
import { decodePendingAuth, PENDING_AUTH_COOKIE } from "@/lib/checkout/pending-auth-cookie"

// Called right after a guest order is created, only when the guest verified
// their email via OTP earlier in the checkout form. Picks up the
// refresh_token held by app/api/auth/otp/checkout/verify/route.ts and runs
// the same native-to-web session bridge the post-checkout
// GuestPasskeyPromotion upsell already uses — just triggered automatically
// instead of via a separate click, and routed back to the order's own
// confirmation page instead of /account.
export async function POST(request: NextRequest) {
  let body: { order_number?: string }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  if (!body.order_number) {
    return NextResponse.json({ error: "order_number is required" }, { status: 400 })
  }

  const jar = await cookies()
  const pendingAuthToken = jar.get(PENDING_AUTH_COOKIE)?.value
  const guestSid = jar.get("guest_sid")?.value
  jar.delete(PENDING_AUTH_COOKIE)

  if (!pendingAuthToken || !guestSid) {
    return NextResponse.json({ error: "No pending email verification for this checkout" }, { status: 400 })
  }

  const pendingAuth = await decodePendingAuth(pendingAuthToken)
  if (!pendingAuth) {
    return NextResponse.json({ error: "Email verification expired — please check out again" }, { status: 400 })
  }

  if (pendingAuth.authSub) {
    try {
      await syncGuestProfileToAuth0(guestSid, pendingAuth.authSub)
    } catch (err) {
      console.error("[otp-checkout-bridge] failed to sync profile to Auth0:", err)
    }
  }

  try {
    const redirectTo = `/order-confirmation?order=${encodeURIComponent(body.order_number)}`
    const claimUrl = `/api/auth/claim-guest-order?sid=${guestSid}&redirectTo=${encodeURIComponent(redirectTo)}`
    const redirect_url = await bridgeRefreshTokenToSessionUrl(pendingAuth.refreshToken, claimUrl)
    return NextResponse.json({ redirect_url })
  } catch (err) {
    const message = err instanceof SessionBridgeError ? err.message : "Failed to bridge session"
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
