"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import Image from "next/image"
import Link from "next/link"
import { startAuthentication } from "@simplewebauthn/browser"
import type { User } from "@auth0/nextjs-auth0/types"
import { CalendarIcon, Loader2, Mail, Store, Truck } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp"
import { Separator } from "@/components/ui/separator"
import { Spinner } from "@/components/ui/spinner"
import { Calendar } from "@/components/ui/calendar"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { AddressAutocompleteInput } from "@/components/address-autocomplete-input"
import { BuyWithMaisonCreditButton } from "@/components/checkout/buy-with-maison-credit-button"
import { useCart } from "@/lib/cart-context"
import { toast } from "sonner"
import { FieldGroup, Field, FieldLabel } from "@/components/ui/field"
import { formatGBP } from "@/lib/format"
import { cn } from "@/lib/utils"
import { submitOrder, submitGuestOrder } from "@/app/(store)/checkout/actions"
import {
  prefillFromUser,
  buildSignupUrl,
  buildScopeUpgradeUrl,
  buildGuestConfirmationUrl,
} from "@/lib/checkout/prefill"
import { withAnonTransferToken } from "@/lib/anon-session-client"

interface CheckoutFormProps {
  user: User | null
  isPoppyAgent?: boolean
}

export function CheckoutForm({ user, isPoppyAgent = false }: CheckoutFormProps) {
  const router = useRouter()
  const { items, isLoaded, subtotal, clearCart } = useCart()
  const [isLoading, setIsLoading] = useState(false)
  const isLoggedIn = Boolean(user)
  const hasStartedPasskeyLoginRef = useRef(false)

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

  type OtpStep = "idle" | "sending" | "sent" | "verifying"
  const [otpStep, setOtpStep] = useState<OtpStep>("idle")
  const [otpAuthSession, setOtpAuthSession] = useState<string | null>(null)
  const [otpCode, setOtpCode] = useState("")

  const [deliveryMethod, setDeliveryMethod] = useState<"ship" | "collect">("ship")
  const [collectionDate, setCollectionDate] = useState<Date | undefined>(undefined)
  const isCollecting = deliveryMethod === "collect"

  const vat = subtotal * 0.2
  const shipping = isCollecting ? 0 : subtotal >= 100 ? 0 : 4.99
  const total = subtotal + vat + shipping

  // Collection needs at least a couple of days' lead time — matches the
  // kiosk/store fulfillment story, not an instant same-day pickup.
  const earliestCollectionDate = useMemo(() => {
    const date = new Date()
    date.setDate(date.getDate() + 2)
    date.setHours(0, 0, 0, 0)
    return date
  }, [])

  const handleChange = (field: string, value: string) => {
    setFormData((prev) => ({ ...prev, [field]: value }))
  }

  // Silently check whether this browser already has a passkey for this site
  // (discoverable credential — no username needed) and offer it via the
  // browser's native autofill UI on the email field below. Passive
  // enhancement only: any failure (unsupported, no passkey, user dismissed
  // the prompt) is swallowed and the guest form remains fully usable.
  useEffect(() => {
    if (isLoggedIn) return
    if (typeof window === "undefined") return

    // Guard against React Strict Mode's dev-only double-invoke (mount →
    // cleanup → mount again) starting two overlapping conditional-mediation
    // requests — the browser only allows one pending navigator.credentials.get()
    // with conditional mediation at a time, so a second call silently aborts
    // the first, which looks exactly like the autofill prompt flickering and
    // closing. The ref persists across the double-invoke since the component
    // instance itself isn't remounted, only the effect is re-run.
    if (hasStartedPasskeyLoginRef.current) return
    hasStartedPasskeyLoginRef.current = true

    const pkCredential = window.PublicKeyCredential as unknown as {
      isConditionalMediationAvailable?: () => Promise<boolean>
    }
    if (typeof pkCredential?.isConditionalMediationAvailable !== "function") return
    const checkConditionalMediationAvailable: () => Promise<boolean> =
      pkCredential.isConditionalMediationAvailable

    let isMounted = true

    async function attemptPasskeyLogin() {
      try {
        const available = await checkConditionalMediationAvailable()
        if (!available || !isMounted) return

        const startRes = await fetch("/api/auth/passkey/login/start", { method: "POST" })
        const startBody = (await startRes.json()) as {
          data?: { auth_session: string; authn_params_public_key: unknown }
          error?: string
        }
        if (!startRes.ok || !startBody.data || !isMounted) return

        const credential = await startAuthentication({
          optionsJSON: startBody.data.authn_params_public_key as Parameters<
            typeof startAuthentication
          >[0]["optionsJSON"],
          useBrowserAutofill: true,
        })
        if (!isMounted) return

        const completeRes = await fetch("/api/auth/passkey/login/complete", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            auth_session: startBody.data.auth_session,
            authn_response: credential,
            return_to: "/checkout",
          }),
        })
        const completeBody = (await completeRes.json()) as { redirect_url?: string }
        if (!completeRes.ok || !completeBody.redirect_url || !isMounted) return

        window.location.assign(await withAnonTransferToken(completeBody.redirect_url))
      } catch {
        // No passkey chosen, unsupported, or cancelled — nothing to do.
      }
    }

    attemptPasskeyLogin()

    return () => {
      isMounted = false
    }
  }, [isLoggedIn])

  function redirectForStepUp() {
    window.location.assign(buildScopeUpgradeUrl("/checkout"))
  }

  async function redirectForSignup() {
    window.location.assign(await buildSignupUrl(formData))
  }

  // Every plain "Sign in" link below is a direct /auth/login navigation —
  // app/auth/[auth0]/route.ts proxies straight to Auth0's /authorize with
  // no server-side chance to attach anon_transfer_token, since only this
  // browser's localStorage holds the guest's session_token. Must go through
  // withAnonTransferToken (same as the passkey/OTP checkout-signup path in
  // guest-passkey-promotion.tsx) rather than a bare href, or an existing
  // guest's cart/browsing-interest metadata never reaches the signed-in
  // account.
  async function redirectToSignIn(e: React.MouseEvent) {
    e.preventDefault()
    window.location.assign(await withAnonTransferToken("/auth/login?returnTo=/checkout"))
  }

  // Same send-code/verify-code pattern as components/account/email-verification-card.tsx —
  // verifying here immediately establishes a real signed-in session via native-to-web SSO
  // (same as that card and the post-checkout passkey/OTP upsell), redirecting back to this
  // page as a logged-in user rather than just proving identity for later.
  async function sendOtpCode() {
    if (!formData.email) {
      toast.error("Please enter your email address")
      return
    }
    setOtpStep("sending")
    try {
      const res = await fetch("/api/auth/otp/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Guest checkout — same as the post-checkout passkey/OTP upsell
        // (guest-passkey-promotion.tsx): an unrecognized email becomes a new
        // account.
        body: JSON.stringify({ email: formData.email, allow_signup: true }),
      })
      const body = (await res.json()) as { data?: { auth_session: string }; error?: string }
      if (!res.ok || !body.data) {
        throw new Error(body.error ?? `Could not send code (${res.status})`)
      }
      setOtpAuthSession(body.data.auth_session)
      setOtpStep("sent")
    } catch (err) {
      setOtpStep("idle")
      toast.error(err instanceof Error ? err.message : "Could not send verification code")
    }
  }

  async function verifyOtpCode() {
    if (!otpAuthSession || otpCode.length !== 6) return
    setOtpStep("verifying")
    try {
      const res = await fetch("/api/auth/otp/checkout/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ auth_session: otpAuthSession, otp: otpCode }),
      })
      const body = (await res.json()) as { redirect_url?: string; error?: string }
      if (!res.ok || !body.redirect_url) {
        throw new Error(body.error ?? `Verification failed (${res.status})`)
      }
      // Native-to-web SSO — establishes the real session; the browser lands back on
      // /checkout already signed in (cart survives, it's in localStorage).
      window.location.assign(await withAnonTransferToken(body.redirect_url))
    } catch (err) {
      setOtpStep("sent")
      toast.error(err instanceof Error ? err.message : "Could not verify code")
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()

    if (items.length === 0) {
      toast.error("Your cart is empty")
      return
    }

    if (isCollecting && !collectionDate) {
      toast.error("Please choose a collection date")
      return
    }

    const deliveryFields = isCollecting
      ? {
          delivery_method: "collect_in_store" as const,
          collection_date: collectionDate!.toISOString().slice(0, 10),
        }
      : { delivery_method: "ship" as const }

    setIsLoading(true)
    try {
      if (!isLoggedIn) {
        // Guest checkout — create order without auth, then offer passkey signup
        if (!formData.email) {
          toast.error("Please enter your email address")
          setIsLoading(false)
          return
        }
        const cartItems = items.map((item) => ({
          product_id: item.product_id,
          product_name: item.product_name,
          product_sku: item.product_sku,
          quantity: item.quantity,
          size: item.size ?? null,
          color: item.color ?? null,
          unit_price: item.unit_price,
        }))
        const result = await submitGuestOrder({
          email: formData.email,
          items: cartItems,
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
          ...deliveryFields,
        })
        if (result.ok) {
          clearCart()
          router.push(buildGuestConfirmationUrl(result.order_number, formData.email))
          return
        }
        toast.error(result.error || "Failed to create order")
        return
      }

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
        ...deliveryFields,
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
        window.location.assign(await withAnonTransferToken("/auth/login?returnTo=/checkout"))
        return
      }
      toast.error(result.error || "Failed to create order")
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Something went wrong")
    } finally {
      setIsLoading(false)
    }
  }

  if (!isLoaded) {
    return (
      <div className="container mx-auto px-4 py-16 flex items-center justify-center gap-2 text-muted-foreground">
        <Spinner />
        <span>Loading checkout…</span>
      </div>
    )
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

  const recipientName =
    [formData.first_name, formData.last_name].filter(Boolean).join(" ") || formData.email

  const formattedAddress = [
    formData.address_line1,
    formData.address_line2,
    formData.city,
    formData.state,
    formData.postal_code,
    "United Kingdom",
  ]
    .filter(Boolean)
    .join(", ")

  // Signed-in Poppy agent view: exact 1:1 DOM contract matching auth0-poppy-sample
  // so Poppy Playground's review_checkout reads items, addressId, paymentMethodId,
  // and the single `button.place-order` inside `form#place-order[method="post"]`.
  if (isPoppyAgent && isLoggedIn) {
    return (
      <div className="container mx-auto px-4 py-8">
        <h1 className="text-3xl font-semibold mb-8">Checkout</h1>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12 items-start">
          <section aria-labelledby="review-heading" className="bg-card border border-border rounded-lg p-6">
            <h2 id="review-heading" className="text-lg font-semibold mb-4">
              Review your items
            </h2>
            <ul className="cart-lines space-y-4">
              {items.map((item) => (
                <li
                  key={`${item.product_id}-${item.size}-${item.color}`}
                  className="flex gap-3 items-center"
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
                      {` · Qty ${item.quantity}`}
                    </p>
                  </div>
                  <span className="text-sm font-medium">
                    {formatGBP(item.unit_price * item.quantity)}
                  </span>
                </li>
              ))}
            </ul>
          </section>

          <aside className="bg-card border border-border rounded-lg p-6 sticky top-24">
            <form
              id="place-order"
              method="post"
              onSubmit={handleSubmit}
              className="place-order-form space-y-6"
            >
              <fieldset className="pay-options address-options space-y-3">
                <legend className="text-base font-semibold">Shipping address</legend>
                <label className="flex items-center justify-between gap-3 rounded-lg border border-accent bg-background p-4 text-sm cursor-pointer">
                  <div className="flex items-center gap-3">
                    <input
                      type="radio"
                      name="addressId"
                      value="default"
                      defaultChecked
                      className="h-4 w-4 accent-foreground"
                    />
                    <div>
                      <p className="font-medium">{recipientName}</p>
                      <p className="text-xs text-muted-foreground">{formattedAddress}</p>
                    </div>
                  </div>
                  <span className="text-xs font-medium text-emerald-600">Selected</span>
                </label>
              </fieldset>

              <fieldset className="pay-options space-y-3">
                <legend className="text-base font-semibold">Payment method</legend>
                <label className="flex items-center justify-between gap-3 rounded-lg border border-accent bg-background p-4 text-sm cursor-pointer">
                  <div className="flex items-center gap-3">
                    <input
                      type="radio"
                      name="paymentMethodId"
                      value="visa_4242"
                      defaultChecked
                      className="h-4 w-4 accent-foreground"
                    />
                    <div>
                      <p className="font-medium">Visa ending in 4242</p>
                      <p className="text-xs text-muted-foreground">
                        Expires 12/28 · Default payment method
                      </p>
                    </div>
                  </div>
                  <span className="text-xs font-medium text-emerald-600">Selected</span>
                </label>
              </fieldset>

              <Separator />

              <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Subtotal</span>
                  <span>{formatGBP(subtotal)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Shipping</span>
                  <span>{shipping === 0 ? "FREE" : formatGBP(shipping)}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">VAT (20%)</span>
                  <span>{formatGBP(vat)}</span>
                </div>
                <Separator className="my-2" />
                <div className="flex justify-between font-semibold text-lg">
                  <span>Total</span>
                  <span>{formatGBP(total)}</span>
                </div>
              </div>

              <Button
                type="submit"
                size="lg"
                className="w-full place-order"
                disabled={isLoading}
              >
                {isLoading ? (
                  <>
                    <Spinner className="mr-2" />
                    Placing order…
                  </>
                ) : (
                  `Place order · ${formatGBP(total)}`
                )}
              </Button>
            </form>
          </aside>
        </div>
      </div>
    )
  }

  return (
    <div className="container mx-auto px-4 py-8">
      <h1 className="text-3xl font-semibold mb-8">Checkout</h1>

      <form
        id="place-order"
        method="post"
        onSubmit={handleSubmit}
        className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12"
      >
        <div className="space-y-8">
          {!isLoggedIn && (
            <div className="bg-accent/10 border border-accent/20 rounded-lg p-4 text-sm">
              <p className="font-medium mb-1">New here?</p>
              <p className="text-muted-foreground">
                Fill in your details and we&apos;ll create your MAISON account in
                one step. Already have an account?{" "}
                <a
                  href="/auth/login?returnTo=/checkout"
                  onClick={redirectToSignIn}
                  className="underline font-medium"
                >
                  Sign in
                </a>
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
                autoComplete="username webauthn"
              />
              {isLoggedIn && (
                <p className="text-xs text-muted-foreground">
                  Signed in as {formData.email}
                </p>
              )}
            </Field>

            {!isLoggedIn && (
              <>
                {otpStep === "sent" || otpStep === "verifying" ? (
                  <div className="flex flex-col gap-3">
                    <p className="text-sm text-muted-foreground">
                      Enter the code we sent to{" "}
                      <span className="font-medium text-foreground">{formData.email}</span>
                    </p>
                    <InputOTP
                      maxLength={6}
                      value={otpCode}
                      onChange={setOtpCode}
                      disabled={otpStep === "verifying"}
                    >
                      <InputOTPGroup>
                        <InputOTPSlot index={0} />
                        <InputOTPSlot index={1} />
                        <InputOTPSlot index={2} />
                        <InputOTPSlot index={3} />
                        <InputOTPSlot index={4} />
                        <InputOTPSlot index={5} />
                      </InputOTPGroup>
                    </InputOTP>
                    <div className="flex items-center gap-2">
                      <Button
                        type="button"
                        onClick={verifyOtpCode}
                        disabled={otpCode.length !== 6 || otpStep === "verifying"}
                        size="sm"
                      >
                        {otpStep === "verifying" ? <Loader2 className="h-4 w-4 animate-spin" /> : "Verify"}
                      </Button>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setOtpStep("idle")
                          setOtpCode("")
                        }}
                        disabled={otpStep === "verifying"}
                      >
                        Cancel
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={sendOtpCode}
                    disabled={otpStep === "sending"}
                    className="gap-2"
                  >
                    {otpStep === "sending" ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Mail className="h-4 w-4" />
                    )}
                    {otpStep === "sending" ? "Sending code…" : "Verify your email with OTP to login or register"}
                  </Button>
                )}
              </>
            )}
          </div>

          <div className="space-y-4">
            <h2 className="text-lg font-semibold">Delivery</h2>
            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setDeliveryMethod("ship")}
                className={cn(
                  "flex flex-col items-center gap-2 rounded-lg border p-4 text-sm transition-colors",
                  deliveryMethod === "ship"
                    ? "border-accent bg-accent/10"
                    : "border-border hover:bg-muted/50",
                )}
              >
                <Truck className="h-5 w-5" />
                <span className="font-medium">Ship to me</span>
              </button>
              <button
                type="button"
                onClick={() => setDeliveryMethod("collect")}
                className={cn(
                  "flex flex-col items-center gap-2 rounded-lg border p-4 text-sm transition-colors",
                  deliveryMethod === "collect"
                    ? "border-accent bg-accent/10"
                    : "border-border hover:bg-muted/50",
                )}
              >
                <Store className="h-5 w-5" />
                <span className="font-medium">Collect in store</span>
              </button>
            </div>
            {isCollecting && (
              <Field>
                <FieldLabel>Collection date</FieldLabel>
                <Popover>
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      className={cn(
                        "w-full justify-start text-left font-normal",
                        !collectionDate && "text-muted-foreground",
                      )}
                    >
                      <CalendarIcon className="mr-2 h-4 w-4" />
                      {collectionDate
                        ? collectionDate.toLocaleDateString("en-GB", {
                            weekday: "long",
                            day: "numeric",
                            month: "long",
                          })
                        : "Choose a date"}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                      mode="single"
                      selected={collectionDate}
                      onSelect={setCollectionDate}
                      disabled={{ before: earliestCollectionDate }}
                      autoFocus
                    />
                  </PopoverContent>
                </Popover>
                <p className="text-xs text-muted-foreground">
                  We&apos;ll have your order ready to collect from this date.
                </p>
              </Field>
            )}
          </div>

          <fieldset className="space-y-4">
            <legend className="text-lg font-semibold">
              {isCollecting ? "Billing Address" : "Shipping Address"}
            </legend>

            {formData.address_line1 && (
              <label className="flex items-center justify-between gap-3 rounded-lg border border-accent bg-card p-4 text-sm cursor-pointer">
                <div className="flex items-center gap-3">
                  <input
                    type="radio"
                    name="addressId"
                    value="default"
                    defaultChecked
                    className="h-4 w-4 accent-foreground"
                  />
                  <div>
                    <p className="font-medium">{recipientName}</p>
                    <p className="text-xs text-muted-foreground">{formattedAddress}</p>
                  </div>
                </div>
                <span className="text-xs font-medium text-emerald-600">Selected</span>
              </label>
            )}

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
              <AddressAutocompleteInput
                required
                value={formData.address_line1}
                onChange={(value) => handleChange("address_line1", value)}
                onAddressSelect={(address) => {
                  setFormData((prev) => ({
                    ...prev,
                    address_line1: address.address_line1,
                    city: address.city || prev.city,
                    state: address.state || prev.state,
                    postal_code: address.postal_code || prev.postal_code,
                  }))
                }}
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
            <FieldGroup className="grid grid-cols-2 gap-4">
              <Field>
                <FieldLabel>Town / City</FieldLabel>
                <Input
                  required
                  value={formData.city}
                  onChange={(e) => handleChange("city", e.target.value)}
                />
              </Field>
              <Field>
                <FieldLabel>County (optional)</FieldLabel>
                <Input
                  value={formData.state}
                  onChange={(e) => handleChange("state", e.target.value)}
                />
              </Field>
            </FieldGroup>
            <FieldGroup className="grid grid-cols-2 gap-4">
              <Field>
                <FieldLabel>Postcode</FieldLabel>
                <Input
                  required
                  value={formData.postal_code}
                  onChange={(e) =>
                    handleChange("postal_code", e.target.value.toUpperCase())
                  }
                  autoComplete="postal-code"
                />
              </Field>
              <Field>
                <FieldLabel>Country</FieldLabel>
                <Input value="United Kingdom" disabled readOnly />
              </Field>
            </FieldGroup>
          </fieldset>

          <fieldset className="space-y-3">
            <legend className="text-lg font-semibold">Payment Method</legend>
            <label className="flex items-center justify-between gap-3 rounded-lg border border-accent bg-card p-4 text-sm cursor-pointer">
              <div className="flex items-center gap-3">
                <input
                  type="radio"
                  name="paymentMethodId"
                  value="visa_4242"
                  defaultChecked
                  className="h-4 w-4 accent-foreground"
                />
                <div>
                  <p className="font-medium">Visa ending in 4242</p>
                  <p className="text-xs text-muted-foreground">
                    Expires 12/28 · Default payment method
                  </p>
                </div>
              </div>
              <span className="text-xs font-medium text-emerald-600">Selected</span>
            </label>
          </fieldset>

          {!isLoggedIn && (
            <Button asChild type="button" variant="outline" size="lg" className="w-full">
              <a href="/auth/login?returnTo=/checkout" onClick={redirectToSignIn}>
                Sign in to your account
              </a>
            </Button>
          )}

          {isLoggedIn && !isPoppyAgent && (
            <>
              <div className="relative my-2">
                <Separator />
                <span className="absolute left-1/2 -translate-x-1/2 -top-2.5 bg-background px-3 text-xs uppercase tracking-wide text-muted-foreground">
                  or
                </span>
              </div>

              <BuyWithMaisonCreditButton
                className="w-full"
                disabled={isLoading}
                label={`Pay with Maison Credit — ${formatGBP(total)}`}
                getInput={() => {
                  if (
                    !formData.first_name ||
                    !formData.last_name ||
                    !formData.address_line1 ||
                    !formData.city ||
                    !formData.postal_code
                  ) {
                    toast.error("Please fill in your shipping address before paying with Maison Credit")
                    return null
                  }
                  return {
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
                  }
                }}
              />
            </>
          )}
        </div>

        <div>
          <div className="bg-card border border-border rounded-lg p-6 sticky top-24">
            <h2 className="text-lg font-semibold mb-4">Review your items</h2>

            <ul className="space-y-4 mb-6">
              {items.map((item) => (
                <li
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
                    {formatGBP(item.unit_price * item.quantity)}
                  </span>
                </li>
              ))}
            </ul>

            <Separator className="my-4" />

            <div className="space-y-2 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Subtotal</span>
                <span>{formatGBP(subtotal)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">{isCollecting ? "Collection" : "Shipping"}</span>
                <span>{shipping === 0 ? "FREE" : formatGBP(shipping)}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted-foreground">VAT (20%)</span>
                <span>{formatGBP(vat)}</span>
              </div>
            </div>

            <Separator className="my-4" />

            <div className="flex justify-between font-semibold text-lg">
              <span>Total</span>
              <span>{formatGBP(total)}</span>
            </div>

            <Button
              type="submit"
              size="lg"
              className="w-full mt-6 place-order"
              disabled={isLoading}
            >
              {isLoading ? (
                <>
                  <Spinner className="mr-2" />
                  Processing...
                </>
              ) : isLoggedIn ? (
                `Place order · ${formatGBP(total)}`
              ) : (
                `Continue as Guest — ${formatGBP(total)}`
              )}
            </Button>
          </div>
        </div>
      </form>
    </div>
  )
}
