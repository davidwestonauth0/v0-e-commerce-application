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

  // Lets the checkout-page OTP bridge land the user back on their own order
  // confirmation page instead of the default /account destination — only
  // honored when it's a same-origin relative path, never an absolute URL.
  const redirectTo = request.nextUrl.searchParams.get("redirectTo")
  const destination = redirectTo && redirectTo.startsWith("/") ? redirectTo : "/account?guest_claimed=1"

  if (guestSid) {
    jar.delete("guest_sid")
    try {
      // Profile sync (name/address/email-verified) happens earlier now, in
      // passkey/complete and otp/complete, before the session-transfer
      // redirect — not here. This route only claims the order itself.
      const supabase = await createClient()
      const auth0UserId = session.user.sub as string

      // .maybeSingle() errors out (and, unchecked, silently looks like "not
      // found") if more than one row shares this guest_session_id — which
      // shouldn't happen now that every order-placing path always mints a
      // fresh id, but a defensive fallback beats an order vanishing again.
      const { data: guestCustomers, error: guestLookupError } = await supabase
        .from("customers")
        .select("id")
        .eq("guest_session_id", guestSid)
        .eq("is_guest", true)
        .is("auth0_user_id", null)
        .order("created_at", { ascending: false })

      if (guestLookupError) {
        console.error("[claim-guest-order] guest customer lookup failed:", guestLookupError)
      }
      if (guestCustomers && guestCustomers.length > 1) {
        console.warn(
          `[claim-guest-order] ${guestCustomers.length} customer rows share guest_session_id ${guestSid} — claiming the most recent, leaving the rest orphaned.`,
        )
      }
      const guestCustomer = guestCustomers?.[0] ?? null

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

  return NextResponse.redirect(new URL(destination, request.nextUrl.origin))
}
