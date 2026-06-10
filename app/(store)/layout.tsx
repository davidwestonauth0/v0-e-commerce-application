import { getUser } from "@/lib/auth0"
import { Header } from "@/components/store/header"
import { Footer } from "@/components/store/footer"
import { CartProvider } from "@/lib/cart-context"
import { AgentDialog } from "@/components/agent/AgentDialog"

export default async function StoreLayout({
  children,
}: {
  children: React.ReactNode
}) {
  const user = await getUser()

  return (
    <CartProvider>
      <div className="flex min-h-screen flex-col">
        <Header user={user} />
        <main className="flex-1">{children}</main>
        <Footer />
        {user && <AgentDialog />}
      </div>
    </CartProvider>
  )
}
