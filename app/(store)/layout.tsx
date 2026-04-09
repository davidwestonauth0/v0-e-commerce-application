import { auth0 } from "@/lib/auth0"
import { Header } from "@/components/store/header"
import { Footer } from "@/components/store/footer"
import { CartProvider } from "@/lib/cart-context"

export default async function StoreLayout({
  children,
}: {
  children: React.ReactNode
}) {
  let user = null
  try {
    const session = await auth0.getSession()
    user = session?.user || null
  } catch {
    // Auth0 not configured, continue without user
  }

  return (
    <CartProvider>
      <div className="flex min-h-screen flex-col">
        <Header user={user} />
        <main className="flex-1">{children}</main>
        <Footer />
      </div>
    </CartProvider>
  )
}
