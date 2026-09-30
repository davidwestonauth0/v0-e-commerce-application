import Link from "next/link"
import { cookies } from "next/headers"
import { CheckCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { GuestPasskeyPromotion } from "@/components/checkout/guest-passkey-promotion"
import { CalendarReminderButton } from "@/components/checkout/calendar-reminder-button"
import { ClearCartOnMount } from "./clear-cart-on-mount"
import { auth0 } from "@/lib/auth0"
import { createClient } from "@/lib/supabase/server"
import { getGuestOrder } from "@/lib/guest-orders"
import type { Order } from "@/lib/types"

interface OrderConfirmationProps {
  searchParams: Promise<{ order?: string; guest?: string; email?: string; paid_with?: string }>
}

function decodeBase64Url(encoded: string): string {
  try {
    const padded = encoded + "===".slice((encoded.length + 3) % 4)
    const base64 = padded.replace(/-/g, "+").replace(/_/g, "/")
    return Buffer.from(base64, "base64").toString("utf8")
  } catch {
    return encoded
  }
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

function formatDate(iso: string): string {
  return new Date(`${iso}T00:00:00`).toLocaleDateString("en-GB", {
    weekday: "long",
    day: "numeric",
    month: "long",
  })
}

export default async function OrderConfirmationPage({ searchParams }: OrderConfirmationProps) {
  const params = await searchParams
  const orderNumber = params.order || "N/A"
  const isGuest = params.guest === "1"
  const email = params.email ? decodeBase64Url(params.email) : ""
  const paidWithMaison = params.paid_with === "maison"

  let order: Order | null = null
  if (orderNumber !== "N/A") {
    if (isGuest) {
      const jar = await cookies()
      const guestSid = jar.get("guest_sid")?.value
      if (guestSid) order = await getGuestOrder(orderNumber, guestSid)
    } else {
      order = await getSignedInOrder(orderNumber)
    }
  }

  const isCollectInStore = order?.shipping_method === "collect_in_store"
  const reminderDate = isCollectInStore ? order?.collection_date : order?.estimated_delivery_date
  const returnTo = `/order-confirmation?order=${encodeURIComponent(orderNumber)}`

  return (
    <div className="container mx-auto px-4 py-16 max-w-xl text-center">
      {paidWithMaison && <ClearCartOnMount />}
      <div className="flex justify-center mb-6">
        <CheckCircle className="h-16 w-16 text-green-600" />
      </div>

      <h1 className="text-3xl font-semibold mb-4">Thank You for Your Order!</h1>

      <p className="text-muted-foreground mb-2">
        Your order has been placed successfully.
      </p>

      <p className="text-lg font-medium mb-8">
        Order Number: <span className="text-accent">{orderNumber}</span>
      </p>

      <div className="bg-card border border-border rounded-lg p-6 mb-8 text-left">
        <h2 className="font-semibold mb-4">What happens next?</h2>
        <ul className="space-y-3 text-sm text-muted-foreground">
          <li className="flex gap-3">
            <span className="font-medium text-foreground">1.</span>
            You will receive an order confirmation email shortly.
          </li>
          <li className="flex gap-3">
            <span className="font-medium text-foreground">2.</span>
            {isCollectInStore
              ? "We'll notify you when your order is ready to collect."
              : "We will notify you when your order ships."}
          </li>
          <li className="flex gap-3">
            <span className="font-medium text-foreground">3.</span>
            {isCollectInStore
              ? order?.collection_date
                ? `Ready for collection: ${formatDate(order.collection_date)}.`
                : "Ready for collection: we'll confirm a date shortly."
              : order?.estimated_delivery_date
                ? `Expected delivery: ${formatDate(order.estimated_delivery_date)}.`
                : "Expected delivery: 5-7 business days."}
          </li>
        </ul>
      </div>

      {!isGuest && reminderDate && (
        <div className="bg-card border border-border rounded-lg p-6 mb-8 text-left">
          <h2 className="font-semibold mb-2">
            {isCollectInStore ? "Remember to collect your order" : "Remember your delivery"}
          </h2>
          <p className="text-sm text-muted-foreground mb-4">
            Add a reminder to your Google Calendar for {formatDate(reminderDate)}.
          </p>
          <CalendarReminderButton
            orderNumber={orderNumber}
            date={reminderDate}
            kind={isCollectInStore ? "collection" : "delivery"}
            returnTo={returnTo}
          />
        </div>
      )}

      {isGuest && email && (
        <div className="mb-8 text-left">
          <GuestPasskeyPromotion
            email={email}
            orderNumber={orderNumber}
          />
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-4 justify-center">
        <Button asChild>
          <Link href="/shop">Continue Shopping</Link>
        </Button>
        {!isGuest && (
          <Button asChild variant="outline">
            <Link href="/account">View Order History</Link>
          </Button>
        )}
      </div>
    </div>
  )
}
