import { type NextRequest, NextResponse } from "next/server"
import { cookies } from "next/headers"
import { auth0 } from "@/lib/auth0"
import { createClient } from "@/lib/supabase/server"

// Called after the native-to-web SSO redirect establishes a session.
// Links any pending guest order to the newly authenticated user.
export async function GET(request: NextRequest) {
  if (!auth0) {
    return NextResponse.redirect(new URL("/", request.nextUrl.origin))
  }

  const session = await auth0.getSession()
  if (!session?.user) {
    return NextResponse.redirect(new URL("/auth/login?returnTo=/api/auth/claim-guest-order", request.nextUrl.origin))
  }

  const jar = await cookies()
  // sid in the URL is the correlation ID threaded through the Auth0 redirect;
  // fall back to the cookie in case the URL param was not set.
  const guestSid = request.nextUrl.searchParams.get("sid") ?? jar.get("guest_sid")?.value

  if (guestSid) {
    jar.delete("guest_sid")
    try {
      // Profile sync (name/address/email-verified) happens earlier now, in
      // passkey/complete and otp/complete, before the session-transfer
      // redirect — not here. This route only claims the order itself.
      const supabase = await createClient()
      await supabase
        .from("customers")
        .update({ auth0_user_id: session.user.sub as string })
        .eq("guest_session_id", guestSid)
        .eq("is_guest", true)
        .is("auth0_user_id", null)
    } catch (err) {
      console.error("[claim-guest-order] failed to claim order:", err)
    }
  }

  return NextResponse.redirect(new URL("/account?guest_claimed=1", request.nextUrl.origin))
}
