import { type NextRequest, NextResponse } from "next/server"
import {
  buildSessionTransferLoginUrl,
  consumePendingRedemptionCookie,
} from "@/lib/admin/impersonation"

// Static, generic landing point reached via /auth/logout?returnTo=<this
// route's fixed URL> (see startImpersonation() in ../actions.ts). Session
// Delegation refuses to establish a delegated session while the redeeming
// browser already holds ANY session under the tenant domain — including the
// admin's own — so the admin must be logged out first. This route's URL
// never varies (the transfer token travels via a short-lived cookie, not a
// query param), which is what lets it be a static entry in Allowed Logout
// URLs. Once here, it reinitiates login with the token via our own
// /auth/login, so the SDK builds a real PKCE/state transaction rather than
// us hand-rolling /authorize (which /auth/callback would reject).
export async function GET(request: NextRequest) {
  const pending = await consumePendingRedemptionCookie()
  console.log("[impersonation/redeem] received:", { hasPending: Boolean(pending) })

  if (!pending) {
    console.error("[impersonation/redeem] no pending redemption found")
    return NextResponse.redirect(new URL("/account?error=impersonation_failed", request.url))
  }

  const loginUrl = buildSessionTransferLoginUrl(pending.transferToken, pending.returnTo)
  console.log("[impersonation/redeem] redirecting to /auth/login:", { returnTo: pending.returnTo })
  return NextResponse.redirect(loginUrl)
}
