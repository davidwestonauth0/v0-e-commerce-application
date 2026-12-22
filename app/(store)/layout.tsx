import { cookies, headers } from "next/headers"
import { auth0, getUserWithClaims } from "@/lib/auth0"
import { userHasImpersonationRole } from "@/lib/admin/impersonation"
import { Header } from "@/components/store/header"
import { Footer } from "@/components/store/footer"
import { CartProvider } from "@/lib/cart-context"
import type { CartItem } from "@/lib/types"
import { AgentDialog } from "@/components/agent/AgentDialog"
import { SessionRefresher } from "@/components/store/session-refresher"
import { AnonymousSessionCleanup } from "@/components/store/anonymous-session-cleanup"
import { GuestSessionDebug } from "@/components/store/guest-session-debug"
import { AuthenticatedSessionDebug } from "@/components/store/authenticated-session-debug"
import { ProviderToggleDebug } from "@/components/store/provider-toggle-debug"
import { ConnectionConfigDebug } from "@/components/store/connection-config-debug"
import { PoppyContextDebug } from "@/components/store/poppy-context-debug"
import { ImpersonationBanner } from "@/components/admin/impersonation-banner"
import { LOCALE_COOKIE, isSupportedLocale, resolveLocaleFromAcceptLanguage } from "@/lib/i18n"

function parseCartCookie(raw: string | undefined): CartItem[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(decodeURIComponent(raw))
    return Array.isArray(parsed) ? (parsed as CartItem[]) : []
  } catch {
    return []
  }
}

export default async function StoreLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const user = await getUserWithClaims()
  const poppy = auth0 ? await auth0.poppy.getContext() : null
  const isPoppyAgent = poppy?.kind === "agent"
  const isImpersonationAdmin = userHasImpersonationRole(user)

  // Set by custom-token-exchange-impersonation.js's setActor() call — present
  // only on a delegated Session Delegation session, never on a normal login.
  // Exclude Poppy agent sessions, which also carry an `act` claim.
  const actingAs = !isPoppyAgent
    ? (user?.act as { sub?: string; email?: string } | undefined)
    : undefined

  const cookieStore = await cookies()
  const cookieLocale = cookieStore.get(LOCALE_COOKIE)?.value
  const initialLocale = isSupportedLocale(cookieLocale)
    ? cookieLocale
    : resolveLocaleFromAcceptLanguage((await headers()).get("accept-language"))
  const initialCartItems = parseCartCookie(cookieStore.get("maison_cart")?.value)

  return (
    <CartProvider initialItems={initialCartItems}>
      <SessionRefresher />
      <AnonymousSessionCleanup isAuthenticated={Boolean(user)} />
      <GuestSessionDebug isAuthenticated={Boolean(user)} />
      <AuthenticatedSessionDebug isAuthenticated={Boolean(user)} />
      <ProviderToggleDebug />
      <ConnectionConfigDebug />
      <PoppyContextDebug />
      <div className="flex min-h-screen flex-col">
        {actingAs && (
          <ImpersonationBanner
            targetName={user?.name || user?.email || "this user"}
            actorEmail={actingAs.email}
          />
        )}
        <Header user={user} initialLocale={initialLocale} isImpersonationAdmin={isImpersonationAdmin} />
        <main className="flex-1">{children}</main>
        <Footer />
        <AgentDialog isAuthenticated={Boolean(user)} />
      </div>
    </CartProvider>
  )
}
