import { redirect } from "next/navigation"
import { auth0, getUserWithClaims } from "@/lib/auth0"
import { CheckoutForm } from "@/components/checkout/checkout-form"
import { prefillFromUser, buildScopeUpgradeUrl } from "@/lib/checkout/prefill"

interface CheckoutPageProps {
  searchParams: Promise<{ profiled?: string }>
}

export default async function CheckoutPage({ searchParams }: CheckoutPageProps) {
  const { profiled } = await searchParams
  const user = auth0 ? await getUserWithClaims() : null

  // If the user is signed in but is missing the OIDC `address` claim, send
  // them through Auth0 once so a tenant-side Form/Action can collect it
  // (progressive profiling). The `profiled=1` marker on the return trip
  // breaks the loop if Auth0 doesn't end up enriching the claim — the form
  // will then fall back to letting the user type the address by hand.
  if (user && profiled !== "1") {
    const prefill = prefillFromUser(user)
    if (!prefill.hasAddressClaim) {
      redirect(buildScopeUpgradeUrl("/checkout?profiled=1"))
    }
  }

  return <CheckoutForm user={user ?? null} />
}
