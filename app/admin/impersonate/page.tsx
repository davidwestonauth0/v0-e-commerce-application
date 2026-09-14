import { redirect } from "next/navigation"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { auth0, getUserWithClaims, isAuth0Configured } from "@/lib/auth0"
import { userHasImpersonationRole, ROLES_CLAIM_NAMESPACE, IMPERSONATION_ROLE } from "@/lib/admin/impersonation"
import { ImpersonateSearch } from "@/components/admin/impersonate-search"

export default async function ImpersonatePage() {
  if (!isAuth0Configured || !auth0) {
    console.log("[admin/impersonate] redirecting to / — Auth0 not configured")
    redirect("/")
  }

  const session = await auth0.getSession()
  if (!session?.user) {
    console.log("[admin/impersonate] redirecting to /auth/login — no session")
    redirect("/auth/login?returnTo=/admin/impersonate")
  }

  // Don't reveal this page exists to non-admins — redirect to the storefront
  // rather than showing an access-denied message.
  const userWithClaims = await getUserWithClaims()
  const hasRole = userHasImpersonationRole(userWithClaims)
  console.log("[admin/impersonate] role check:", {
    sub: session.user.sub,
    email: session.user.email,
    rolesClaimNamespace: ROLES_CLAIM_NAMESPACE,
    requiredRole: IMPERSONATION_ROLE,
    rolesClaimValue: (userWithClaims as Record<string, unknown> | null)?.[ROLES_CLAIM_NAMESPACE],
    hasRole,
    // Full claims payload merged in by getUserWithClaims, to catch a
    // namespace mismatch (e.g. Action still using the placeholder URL) —
    // this is a support-only page so logging it is low-risk, but trim if
    // that changes.
    allClaimKeys: userWithClaims ? Object.keys(userWithClaims) : null,
  })
  if (!hasRole) {
    console.log("[admin/impersonate] redirecting to / — role not present")
    redirect("/")
  }

  return (
    <div className="container mx-auto px-4 py-8 max-w-2xl">
      <Link
        href="/"
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground mb-6"
      >
        <ArrowLeft className="h-4 w-4" />
        Back to site
      </Link>
      <h1 className="text-2xl font-semibold mb-2">Impersonate a user</h1>
      <p className="text-sm text-muted-foreground mb-6">
        Search for a customer by email, then log in as them to help with support. This is
        recorded on Auth0&apos;s side as a delegated session with your account as the actor.
      </p>
      <ImpersonateSearch />
    </div>
  )
}
