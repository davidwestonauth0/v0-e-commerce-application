import { redirect } from "next/navigation"
import Link from "next/link"
import { auth0, getUserWithClaims, isAuth0Configured, sessionHasScope, ORDERS_AUDIENCE } from "@/lib/auth0"
import {
  listAuthenticationMethods,
  listConnections,
  listConnectedAccounts,
  getProfile,
  listConsents,
  type AuthenticationMethod,
  type ConnectedAccountsConnection,
  type ConnectedAccount,
  type Profile,
  type Consent,
} from "@/lib/auth0-myaccount"
import {
  listOrdersForCurrentUser,
  type OrderWithItems,
} from "@/lib/api/orders-client"
import { prefillFromUser, buildAddressStepUpUrl } from "@/lib/checkout/prefill"
import { AddressForm } from "@/components/account/address-form"
import { EmailVerificationCard } from "@/components/account/email-verification-card"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { SecuritySection } from "@/components/account/security-section"
import { ConnectedAccountsSection } from "@/components/account/connected-accounts-section"
import { ProfileSection } from "@/components/account/profile-section"
import { ConsentsSection } from "@/components/account/consents-section"
import { formatGBP } from "@/lib/format"

const statusColors: Record<string, string> = {
  pending: "bg-yellow-100 text-yellow-800",
  confirmed: "bg-blue-100 text-blue-800",
  processing: "bg-purple-100 text-purple-800",
  shipped: "bg-indigo-100 text-indigo-800",
  delivered: "bg-green-100 text-green-800",
  cancelled: "bg-red-100 text-red-800",
}

export default async function AccountPage() {
  if (!isAuth0Configured || !auth0) {
    return (
      <div className="container mx-auto px-4 py-8">
        <div className="max-w-4xl mx-auto text-center">
          <h1 className="text-3xl font-semibold mb-4">Account</h1>
          <p className="text-muted-foreground mb-4">
            Authentication is not configured. Please set up Auth0 environment variables.
          </p>
          <Button asChild>
            <Link href="/shop">Continue Shopping</Link>
          </Button>
        </div>
      </div>
    )
  }

  let session = null
  try {
    session = await auth0.getSession()
  } catch {
    // Auth0 error
  }
  
  if (!session?.user) {
    redirect("/auth/login?returnTo=/account")
  }

  // session.user is populated from /userinfo, which silently drops
  // non-namespaced custom claims (street/city/county/postcode) the address
  // form's prefill depends on — getUserWithClaims merges them back in from
  // the ID token.
  const userWithClaims = (await getUserWithClaims()) ?? session.user

  // Set by custom-token-exchange-impersonation.js's setActor() call — present
  // only on a delegated Session Delegation session, never on a normal login
  // (same detection used in app/(store)/layout.tsx for the impersonation banner).
  const actingAs = userWithClaims?.act as { sub?: string; email?: string } | undefined

  // Sensitive-scope step-up: the whole account page requires update:address —
  // its presence in the session's already-granted token is the proof MFA was
  // completed (see auth0-actions/post-login-stepup-address.js). This reads
  // the cached scope directly rather than calling auth0.getAccessToken(),
  // which — if the scope isn't already cached — falls back to a silent
  // refresh_token grant. Refresh grants don't go through /authorize, so they
  // bypass the step-up Action entirely: once a user has consented to
  // update:address even once, a refresh-token check would silently keep
  // handing it back forever, with no way to force MFA again short of
  // revoking the grant at Auth0. Redirecting through buildAddressStepUpUrl
  // whenever the scope isn't already cached ensures the check only ever
  // succeeds via a real interactive /authorize transaction.
  //
  // Skipped entirely for a delegated/impersonated session: Auth0 rejects any
  // interactive prompt on one outright ("Prompts are not allowed for an
  // impersonated session"), so redirecting here would just loop into that
  // error rather than ever completing step-up. The address form renders
  // read-only instead (see addressStepUpBlocked below) — /api/account/address
  // independently re-checks this same scope server-side and will reject the
  // save regardless, so this is a UX guard, not the security boundary.
  const hasStepUpScope = await sessionHasScope("update:address", ORDERS_AUDIENCE || undefined)
  if (!hasStepUpScope && !actingAs) {
    redirect(buildAddressStepUpUrl("/account"))
  }
  const addressStepUpBlocked = !hasStepUpScope && Boolean(actingAs)

  let orders: OrderWithItems[] = []
  let ordersError: string | null = null
  try {
    orders = await listOrdersForCurrentUser()
  } catch (err) {
    ordersError = err instanceof Error ? err.message : "Unknown error"
  }

  let authMethods: AuthenticationMethod[] = []
  let authMethodsError: string | null = null
  try {
    authMethods = await listAuthenticationMethods()
  } catch (err) {
    authMethodsError = err instanceof Error ? err.message : "Unknown error"
  }

  let connections: ConnectedAccountsConnection[] = []
  let connectedAccounts: ConnectedAccount[] = []
  let connectedAccountsError: string | null = null
  try {
    ;[connections, connectedAccounts] = await Promise.all([
      listConnections(),
      listConnectedAccounts(),
    ])
  } catch (err) {
    connectedAccountsError = err instanceof Error ? err.message : "Unknown error"
  }

  let profile: Profile | null = null
  let profileError: string | null = null
  try {
    profile = await getProfile()
  } catch (err) {
    profileError = err instanceof Error ? err.message : "Unknown error"
  }

  let consents: Consent[] = []
  let consentsError: string | null = null
  try {
    consents = await listConsents()
  } catch (err) {
    consentsError = err instanceof Error ? err.message : "Unknown error"
  }

  return (
    <div className="container mx-auto px-4 py-8">
      <div className="max-w-4xl mx-auto">
        <div className="flex items-center justify-between mb-8">
          <div>
            <h1 className="text-3xl font-semibold">My Account</h1>
            <p className="text-muted-foreground mt-1">
              Welcome back, {session.user.name || session.user.email}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {/* Links straight to the tenant's Universal Portal profile page
                rather than through /auth/login's prompt_profile=manage flow —
                the portal handles its own auth (redirecting to login first if
                the shopper doesn't already have a session there). Plain <a>,
                not Next.js <Link>, since this is cross-origin. */}
            <Button asChild variant="outline">
              <a href="https://login.maison.westondemos.co.uk/portals/my-portal/pages/profile">
                Manage my account
              </a>
            </Button>
            <Button asChild variant="outline">
              <a href="/auth/logout">Sign Out</a>
            </Button>
          </div>
        </div>

        <div className="space-y-8">
          {session.user.email && !session.user.email_verified && (
            <EmailVerificationCard email={session.user.email} />
          )}

          <section>
            <h2 className="text-xl font-semibold mb-4">Order History</h2>

            {ordersError ? (
              <div className="bg-card border border-border rounded-lg p-6">
                <p className="text-sm text-muted-foreground">
                  We couldn&apos;t load your orders.
                </p>
                <p className="mt-2 text-xs text-muted-foreground font-mono break-words">
                  {ordersError}
                </p>
                {/* Detected Bearer session — surface a recovery action that
                    triggers a full-page redirect through the Auth0 logout
                    flow, so the next sign-in mints a DPoP-bound token. */}
                {/got: Bearer/i.test(ordersError) && (
                  <div className="mt-4">
                    <Button asChild variant="outline" size="sm">
                      <a href="/auth/logout">Re-authenticate to enable DPoP</a>
                    </Button>
                  </div>
                )}
              </div>
            ) : orders.length === 0 ? (
              <div className="bg-card border border-border rounded-lg p-8 text-center">
                <p className="text-muted-foreground mb-4">You haven&apos;t placed any orders yet.</p>
                <Button asChild>
                  <Link href="/shop">Start Shopping</Link>
                </Button>
              </div>
            ) : (
              <div className="space-y-4">
                {orders.map((order) => (
                  <div
                    key={order.id}
                    className="bg-card border border-border rounded-lg p-6"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-4 mb-4">
                      <div>
                        <p className="font-semibold">{order.order_number}</p>
                        <p className="text-sm text-muted-foreground">
                          {new Date(order.created_at).toLocaleDateString("en-GB", {
                            year: "numeric",
                            month: "long",
                            day: "numeric",
                          })}
                        </p>
                        {order.estimated_delivery_date && (
                          <p className="text-sm text-muted-foreground">
                            Estimated delivery:{" "}
                            {new Date(order.estimated_delivery_date).toLocaleDateString("en-GB", {
                              weekday: "long",
                              day: "numeric",
                              month: "long",
                            })}
                          </p>
                        )}
                      </div>
                      <div className="flex items-center gap-3">
                        <Badge className={statusColors[order.status] || ""}>
                          {order.status.charAt(0).toUpperCase() + order.status.slice(1)}
                        </Badge>
                        <span className="font-semibold">{formatGBP(order.total)}</span>
                      </div>
                    </div>
                    
                    <div className="space-y-2">
                      {order.order_items.map((item) => (
                        <div
                          key={item.id}
                          className="flex items-center justify-between text-sm"
                        >
                          <span className="text-muted-foreground">
                            {item.product_name} x{item.quantity}
                            {item.size && ` (${item.size})`}
                            {item.color && ` - ${item.color}`}
                          </span>
                          <span>{formatGBP(item.total_price)}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section>
            <h2 className="text-xl font-semibold mb-4">Delivery address</h2>
            {addressStepUpBlocked ? (
              <div className="bg-card border border-border rounded-lg p-6">
                <p className="text-sm text-muted-foreground">
                  Address changes require a fresh sign-in and can&apos;t be made from a
                  delegated support session. Sign in directly as this user to update it.
                </p>
              </div>
            ) : (
              <AddressForm initial={prefillFromUser(userWithClaims)} />
            )}
          </section>

          <ProfileSection profile={profile} error={profileError} />

          <SecuritySection methods={authMethods} error={authMethodsError} />

          <ConnectedAccountsSection
            connections={connections}
            accounts={connectedAccounts}
            error={connectedAccountsError}
          />

          <ConsentsSection consents={consents} error={consentsError} />
        </div>
      </div>
    </div>
  )
}
