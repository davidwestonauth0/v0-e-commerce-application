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
      const auth0UserId = session.user.sub as string

      const { data: guestCustomer } = await supabase
        .from("customers")
        .select("id")
        .eq("guest_session_id", guestSid)
        .eq("is_guest", true)
        .is("auth0_user_id", null)
        .maybeSingle()

      if (guestCustomer) {
        // customers.auth0_user_id is UNIQUE — if this OTP verification logged
        // the guest into an account that already has its own customer row
        // (e.g. they've ordered before while signed in), the naive
        // UPDATE ... SET auth0_user_id below would violate that constraint.
        // Supabase returns an error object rather than throwing, so a bare
        // try/catch around it never caught this — it failed silently and
        // the guest order was left permanently orphaned. Detect the
        // existing account first and merge onto it instead.
        const { data: existingCustomer } = await supabase
          .from("customers")
          .select("id")
          .eq("auth0_user_id", auth0UserId)
          .maybeSingle()

        if (existingCustomer) {
          await supabase.from("orders").update({ customer_id: existingCustomer.id }).eq("customer_id", guestCustomer.id)
          await supabase.from("addresses").update({ customer_id: existingCustomer.id }).eq("customer_id", guestCustomer.id)
          await supabase.from("customers").delete().eq("id", guestCustomer.id)
        } else {
          const { error } = await supabase
            .from("customers")
            .update({ auth0_user_id: auth0UserId })
            .eq("id", guestCustomer.id)
          if (error) console.error("[claim-guest-order] failed to claim order:", error)
        }
      }
    } catch (err) {
      console.error("[claim-guest-order] failed to claim order:", err)
    }
  }

  return NextResponse.redirect(new URL("/account?guest_claimed=1", request.nextUrl.origin))
}
