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
  const poppy = auth0 ? await auth0.poppy.getContext() : null
  const isPoppyAgent = poppy?.kind === "agent"

  // If the user is signed in but is missing the OIDC `address` claim, send
  // them through Auth0 once so a tenant-side Form/Action can collect it
  // (progressive profiling). Skip for Poppy agents — Auth0 rejects
  // interactive prompts on an impersonated/Poppy session.
  if (user && profiled !== "1" && !isPoppyAgent) {
    const prefill = prefillFromUser(user)
    if (!prefill.hasAddressClaim) {
      redirect(buildScopeUpgradeUrl("/checkout?profiled=1"))
    }
  }

  return <CheckoutForm user={user ?? null} isPoppyAgent={isPoppyAgent} />
}
