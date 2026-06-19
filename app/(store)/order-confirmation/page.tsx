import Link from "next/link"
import { CheckCircle } from "lucide-react"
import { Button } from "@/components/ui/button"
import { GuestPasskeyPromotion } from "@/components/checkout/guest-passkey-promotion"

interface OrderConfirmationProps {
  searchParams: Promise<{ order?: string; guest?: string; email?: string }>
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

export default async function OrderConfirmationPage({ searchParams }: OrderConfirmationProps) {
  const params = await searchParams
  const orderNumber = params.order || "N/A"
  const isGuest = params.guest === "1"
  const email = params.email ? decodeBase64Url(params.email) : ""

  return (
    <div className="container mx-auto px-4 py-16 max-w-xl text-center">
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
            We will notify you when your order ships.
          </li>
          <li className="flex gap-3">
            <span className="font-medium text-foreground">3.</span>
            Expected delivery: 5-7 business days.
          </li>
        </ul>
      </div>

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
