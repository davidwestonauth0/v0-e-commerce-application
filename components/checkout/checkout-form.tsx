"use client"

import { useMemo, useState } from "react"
import { useRouter } from "next/navigation"
import Image from "next/image"
import Link from "next/link"
import type { User } from "@auth0/nextjs-auth0/types"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Separator } from "@/components/ui/separator"
import { Spinner } from "@/components/ui/spinner"
import { useCart } from "@/lib/cart-context"
import { toast } from "sonner"
import { FieldGroup, Field, FieldLabel } from "@/components/ui/field"
import { submitOrder } from "@/app/(store)/checkout/actions"
import {
  prefillFromUser,
  buildSignupUrl,
  buildScopeUpgradeUrl,
} from "@/lib/checkout/prefill"

const US_STATES = [
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA",
  "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD",
  "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ",
  "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC",
  "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY"
]

interface CheckoutFormProps {
  user: User | null
}

export function CheckoutForm({ user }: CheckoutFormProps) {
  const router = useRouter()
  const { items, subtotal, clearCart } = useCart()
  const [isLoading, setIsLoading] = useState(false)
  const isLoggedIn = Boolean(user)

  const initial = useMemo(() => prefillFromUser(user), [user])
  const [formData, setFormData] = useState({
    email: initial.email,
    first_name: initial.first_name,
    last_name: initial.last_name,
    address_line1: initial.address_line1,
    address_line2: initial.address_line2,
    city: initial.city,
    state: initial.state,
    postal_code: initial.postal_code,
    country: initial.country,
  })

  const tax = subtotal * 0.08
  const shipping = subtotal >= 100 ? 0 : 9.99
  const total = subtotal + tax + shipping

  const handleChange = (field: string, value: string) => {
    setFormData((prev) => ({ ...prev, [field]: value }))
  }

  function redirectForStepUp() {
    window.location.assign(buildScopeUpgradeUrl("/checkout"))
  }

  function redirectForSignup() {
    window.location.assign(buildSignupUrl(formData))
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (items.length === 0) {
      toast.error("Your cart is empty")
      return
    }
    if (!isLoggedIn) {
      // Defensive — submit button is disabled in this state, but if a keyboard
      // submission slips through, route them to signup with what they've typed.
      redirectForSignup()
      return
    }

    setIsLoading(true)
    try {
      const result = await submitOrder({
        items,
        shipping_address: {
          first_name: formData.first_name,
          last_name: formData.last_name,
          address_line1: formData.address_line1,
          address_line2: formData.address_line2,
          city: formData.city,
          state: formData.state,
          postal_code: formData.postal_code,
          country: formData.country,
        },
      })

      if (result.ok) {
        clearCart()
        router.push(`/order-confirmation?order=${result.order_number}`)
        return
      }
      if ("needsStepUp" in result) {
        toast.message("One more step", {
          description: "Confirming your address with Auth0 to authorise this order.",
        })
        redirectForStepUp()
        return
      }
      if ("needsLogin" in result) {
        window.location.assign("/auth/login?returnTo=/checkout")
        return
      }
      toast.error(result.error || "Failed to create order")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Something went wrong")
    } finally {
      setIsLoading(false)
    }
  }

  if (items.length === 0) {
    return (
      <div className="container mx-auto px-4 py-16 text-center">
        <h1 className="text-2xl font-semibold mb-4">Your cart is empty</h1>
        <Button asChild>
          <Link href="/shop">Continue Shopping</Link>
        </Button>
      </div>
    )
  }

  return (
    <div className="container mx-auto px-4 py-8">
      <h1 className="text-3xl font-semibold mb-8">Checkout</h1>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12">
        <form onSubmit={handleSubmit} className="space-y-8">
          {!isLoggedIn && (
            <div className="bg-accent/10 border border-accent/20 rounded-lg p-4 text-sm">
              <p className="font-medium mb-1">New here?</p>
              <p className="text-muted-foreground">
                Fill in your details and we&apos;ll create your MAISON account in
                one step. Already have an account?{" "}
                <Link
                  href="/auth/login?returnTo=/checkout"
                  className="underline font-medium"
                >
                  Sign in
                </Link>
                .
              </p>
            </div>
          )}

          {isLoggedIn && !initial.hasAddressClaim && (
            <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-lg p-4 text-sm">
              <p className="font-medium mb-1">Add a shipping address</p>
              <p className="text-amber-900/80 dark:text-amber-100/80">
                We&apos;ll save it to your profile when you place this order.
              </p>
            </div>
          )}

          <div className="space-y-4">
            <h2 className="text-lg font-semibold">Contact</h2>
            <Field>
              <FieldLabel>Email</FieldLabel>
              <Input
                type="email"
                required
                value={formData.email}
                onChange={(e) => handleChange("email", e.target.value)}
                placeholder="your@email.com"
                disabled={isLoggedIn}
              />
              {isLoggedIn && (
                <p className="text-xs text-muted-foreground">
                  Signed in as {formData.email}
                </p>
              )}
            </Field>
          </div>

          <div className="space-y-4">
            <h2 className="text-lg font-semibold">Shipping Address</h2>
            <FieldGroup className="grid grid-cols-2 gap-4">
              <Field>
                <FieldLabel>First Name</FieldLabel>
                <Input
                  required
                  value={formData.first_name}
                  onChange={(e) => handleChange("first_name", e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel>Last Name</FieldLabel>
                <Input
                  required
                  value={formData.last_name}
                  onChange={(e) => handleChange("last_name", e.target.value)}
                />
              </Field>
            </FieldGroup>
            <Field>
              <FieldLabel>Address</FieldLabel>
              <Input
                required
                value={formData.address_line1}
                onChange={(e) => handleChange("address_line1", e.target.value)}
                placeholder="Street address"
              />
            </Field>
            <Field>
              <FieldLabel>Apartment, suite, etc. (optional)</FieldLabel>
              <Input
                value={formData.address_line2}
                onChange={(e) => handleChange("address_line2", e.target.value)}
              />
            </Field>
            <FieldGroup className="grid grid-cols-3 gap-4">
              <Field>
                <FieldLabel>City</FieldLabel>
                <Input
                  required
                  value={formData.city}
                  onChange={(e) => handleChange("city", e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel>State</FieldLabel>
                <Select
                  value={formData.state}
                  onValueChange={(value) => handleChange("state", value)}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="State" />
                  </SelectTrigger>
                  <SelectContent>
                    {US_STATES.map((state) => (
                      <SelectItem key={state} value={state}>
                        {state}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel>ZIP Code</FieldLabel>
                <Input
                  required
                  value={formData.postal_code}
                  onChange={(e) => handleChange("postal_code", e.target.value)}
                />
              </Field>
            </FieldGroup>
          </div>

          <div className="bg-accent/10 border border-accent/20 rounded-lg p-4">
            <p className="text-sm text-muted-foreground">
              <strong>Demo Mode:</strong> This is a demo checkout. No actual payment will be processed.
              Click the button below to simulate a completed order.
            </p>
          </div>

          {isLoggedIn ? (
            <Button type="submit" size="lg" className="w-full" disabled={isLoading}>
              {isLoading ? (
                <>
                  <Spinner className="mr-2" />
                  Processing...
                </>
              ) : (
                `Complete Order - $${total.toFixed(2)}`
              )}
            </Button>
          ) : (
            <div className="space-y-3">
              <Button
                type="button"
                size="lg"
                className="w-full"
                onClick={redirectForSignup}
              >
                Create account & continue - ${total.toFixed(2)}
              </Button>
              <Button asChild type="button" variant="outline" size="lg" className="w-full">
                <Link href="/auth/login?returnTo=/checkout">
                  Sign in & continue
                </Link>
              </Button>
            </div>
          )}
        </form>

        <div>
          <div className="bg-card border border-border rounded-lg p-6 sticky top-24">
            <h2 className="text-lg font-semibold mb-4">Order Summary</h2>

            <div className="space-y-4 mb-6">
              {items.map((item) => (
                <div
                  key={`${item.product_id}-${item.size}-${item.color}`}
                  className="flex gap-3"
                >
                  <div className="relative w-16 h-20 bg-muted rounded overflow-hidden flex-shrink-0">
                    <Image
                      src={item.product_image || "/placeholder.svg"}
                      alt={item.product_name}
                      fill
                      className="object-cover"
                    />
                    <span className="absolute -top-1 -right-1 w-5 h-5 bg-foreground text-background text-xs rounded-full flex items-center justify-center">
                      {item.quantity}
                    </span>
                  </div>
                  <div className="flex-1">
                    <p className="font-medium text-sm">{item.product_name}</p>
                    <p className="text-xs text-muted-foreground">
                      {item.size && `${item.size}`}
                      {item.size && item.color && " / "}
                      {item.color && `${item.color}`}
                    </p>
                  </div>
                  <span className="text-sm font-medium">
                    ${(item.unit_price * item.quantity).toFixed(2)}
                  </span>
                </div>
              ))}
            </div>

            <Separator className="my-4" />

            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Subtotal</span>
                <span>${subtotal.toFixed(2)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Shipping</span>
                <span>{shipping === 0 ? "FREE" : `$${shipping.toFixed(2)}`}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">Tax</span>
                <span>${tax.toFixed(2)}</span>
              </div>
            </div>

            <Separator className="my-4" />

            <div className="flex justify-between font-semibold text-lg">
              <span>Total</span>
              <span>${total.toFixed(2)}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
