import { cookies, headers } from "next/headers"
import { getUser } from "@/lib/auth0"
import { Header } from "@/components/store/header"
import { Footer } from "@/components/store/footer"
import { CartProvider } from "@/lib/cart-context"
import { AgentDialog } from "@/components/agent/AgentDialog"
import { SessionRefresher } from "@/components/store/session-refresher"
import { AnonymousSessionCleanup } from "@/components/store/anonymous-session-cleanup"
import { LOCALE_COOKIE, isSupportedLocale, resolveLocaleFromAcceptLanguage } from "@/lib/i18n"

export default async function StoreLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const user = await getUser()

  const cookieLocale = (await cookies()).get(LOCALE_COOKIE)?.value
  const initialLocale = isSupportedLocale(cookieLocale)
    ? cookieLocale
    : resolveLocaleFromAcceptLanguage((await headers()).get("accept-language"))

  return (
    <CartProvider>
      <SessionRefresher />
      <AnonymousSessionCleanup isAuthenticated={Boolean(user)} />
      <div className="flex min-h-screen flex-col">
        <Header user={user} initialLocale={initialLocale} />
        <main className="flex-1">{children}</main>
        <Footer />
        <AgentDialog isAuthenticated={Boolean(user)} />
      </div>
    </CartProvider>
  )
}
