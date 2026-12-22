"use client"

import Link from "next/link"
import Image from "next/image"
import { Trash2, Minus, Plus, ArrowRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useCart } from "@/lib/cart-context"
import { Separator } from "@/components/ui/separator"
import { Spinner } from "@/components/ui/spinner"
import { Empty, EmptyHeader, EmptyTitle, EmptyDescription, EmptyContent } from "@/components/ui/empty"
import { formatGBP } from "@/lib/format"

export default function CartPage() {
  const { items, isLoaded, removeItem, updateQuantity, subtotal } = useCart()

  const vat = subtotal * 0.2
  const shipping = subtotal >= 100 ? 0 : 4.99
  const total = subtotal + vat + shipping

  if (!isLoaded) {
    return (
      <div className="container mx-auto px-4 py-16 flex items-center justify-center gap-2 text-muted-foreground">
        <Spinner />
        <span>Loading cart…</span>
      </div>
    )
  }

  if (items.length === 0) {
    return (
      <div className="container mx-auto px-4 py-16">
        <Empty>
          <EmptyHeader>
            <EmptyTitle>Your cart is empty</EmptyTitle>
            <EmptyDescription>
              Looks like you haven&apos;t added anything yet. Start shopping to fill your cart.
            </EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button asChild>
              <Link href="/shop">Continue Shopping</Link>
            </Button>
          </EmptyContent>
        </Empty>
      </div>
    )
  }

  return (
    <div className="container mx-auto px-4 py-8">
      <h1 className="text-3xl font-semibold mb-8">Shopping Cart</h1>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-8">
        {/* Cart Items */}
        <div className="lg:col-span-2 space-y-4">
          {items.map((item) => (
            <div
              key={`${item.product_id}-${item.size}-${item.color}`}
              className="flex gap-4 p-4 bg-card border border-border rounded-lg"
            >
              <div className="relative w-24 h-32 flex-shrink-0 bg-muted overflow-hidden rounded">
                <Image
                  src={item.product_image || "/placeholder.svg"}
                  alt={item.product_name}
                  fill
                  className="object-cover"
                />
              </div>

              <div className="flex-1 flex flex-col justify-between">
                <div>
                  <h3 className="font-medium">{item.product_name}</h3>
                  <p className="text-sm text-muted-foreground">
                    {item.size && `Size: ${item.size}`}
                    {item.size && item.color && " / "}
                    {item.color && `Color: ${item.color}`}
                  </p>
                </div>

                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-8 w-8"
                      onClick={() =>
                        updateQuantity(item.product_id, item.quantity - 1, item.size, item.color)
                      }
                    >
                      <Minus className="h-3 w-3" />
                    </Button>
                    <span className="w-8 text-center text-sm">{item.quantity}</span>
                    <Button
                      variant="outline"
                      size="icon"
                      className="h-8 w-8"
                      onClick={() =>
                        updateQuantity(item.product_id, item.quantity + 1, item.size, item.color)
                      }
                    >
                      <Plus className="h-3 w-3" />
                    </Button>
                  </div>

                  <span className="font-medium">
                    {formatGBP(item.unit_price * item.quantity)}
                  </span>
                </div>
              </div>

              <Button
                variant="ghost"
                size="icon"
                className="text-muted-foreground hover:text-destructive"
                onClick={() => removeItem(item.product_id, item.size, item.color)}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
        </div>

        {/* Order Summary */}
        <div className="lg:col-span-1">
          <div className="bg-card border border-border rounded-lg p-6 sticky top-24">
            <h2 className="text-lg font-semibold mb-4">Order Summary</h2>

            <div className="space-y-3 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Subtotal</span>
                <span>{formatGBP(subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">VAT (20%)</span>
                <span>{formatGBP(vat)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Shipping</span>
                <span>{shipping === 0 ? "FREE" : formatGBP(shipping)}</span>
              </div>
              {subtotal < 100 && (
                <p className="text-xs text-muted-foreground">
                  Add {formatGBP(100 - subtotal)} more for free UK shipping
                </p>
              )}
            </div>

            <Separator className="my-4" />

            <div className="flex justify-between font-semibold mb-6">
              <span>Total</span>
              <span>{formatGBP(total)}</span>
            </div>

            <Button asChild className="w-full gap-2">
              <Link href="/checkout">
                Checkout
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>

            <p className="text-xs text-muted-foreground text-center mt-4">
              Secure checkout powered by Stripe
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
