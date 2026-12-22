import Link from "next/link"
import { CheckCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { auth0 } from "@/lib/auth0"
import { createClient } from "@/lib/supabase/server"
import { formatGBP } from "@/lib/format"
import type { Order } from "@/lib/types"

export const metadata = {
  title: "Order placed",
}

interface AccountOrderDetailPageProps {
  params: Promise<{ id: string }>
}

async function getSignedInOrder(orderNumber: string): Promise<Order | null> {
  if (!auth0) return null
  const session = await auth0.getSession()
  if (!session?.user?.sub) return null

  const supabase = await createClient()
  const { data: customer } = await supabase
    .from("customers")
    .select("id")
    .eq("auth0_user_id", session.user.sub)
    .maybeSingle()
  if (!customer) return null

  const { data: order } = await supabase
    .from("orders")
    .select("*")
    .eq("order_number", orderNumber)
    .eq("customer_id", customer.id)
    .maybeSingle()

  return (order as Order | null) ?? null
}

/** Order confirmation page for Poppy agent checkouts (`/account/orders/<id>`). */
export default async function AccountOrderDetailPage({
  params,
}: AccountOrderDetailPageProps) {
  const { id } = await params
  const orderNumber = decodeURIComponent(id)
  const order = await getSignedInOrder(orderNumber)

  return (
    <div className="container mx-auto px-4 py-16 max-w-xl text-center">
      <div className="flex justify-center mb-6">
        <CheckCircle className="h-16 w-16 text-green-600" />
      </div>

      <h1 className="text-3xl font-semibold mb-3">
        {order ? "Order placed" : "Order not found"}
      </h1>

      <p className="text-muted-foreground mb-6">
        {order
          ? "Thanks. Your order is confirmed."
          : "There is no order with that number on this account."}
      </p>

      {order && (
        <div className="bg-card border border-border rounded-lg p-6 mb-8 text-left space-y-2 text-sm">
          <div className="flex justify-between">
            <span className="text-muted-foreground">Order Number</span>
            <span className="font-medium">{order.order_number}</span>
          </div>
          <div className="flex justify-between">
            <span className="text-muted-foreground">Status</span>
            <span className="font-medium capitalize">{order.status || "confirmed"}</span>
          </div>
          {typeof order.total === "number" && (
            <div className="flex justify-between">
              <span className="text-muted-foreground">Total</span>
              <span className="font-medium">{formatGBP(order.total)}</span>
            </div>
          )}
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-4 justify-center">
        <Button asChild>
          <Link href="/shop">Continue Shopping</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/account">View Order History</Link>
        </Button>
      </div>
    </div>
  )
}