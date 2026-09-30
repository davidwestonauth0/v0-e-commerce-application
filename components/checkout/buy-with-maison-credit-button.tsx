"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { toast } from "sonner"
import {
  startMaisonCreditCheckout,
  type StartMaisonCreditCheckoutInput,
} from "@/app/(store)/checkout/maison-credit-actions"

interface BuyWithMaisonCreditButtonProps {
  /** Resolves the cart items to authorize at click time. Return null to abort. */
  getInput: () => StartMaisonCreditCheckoutInput | null
  className?: string
  size?: React.ComponentProps<typeof Button>["size"]
  variant?: React.ComponentProps<typeof Button>["variant"]
  label?: string
  disabled?: boolean
}

// Maison's own checkout offering the identical "Pay with Maison Credit"
// mechanism a third-party retailer like Veridian already offers — the
// redirect still goes to the same Auth0 tenant's /authorize endpoint;
// Maison is simply both the retailer and the authorization server here.
export function BuyWithMaisonCreditButton({
  getInput,
  className,
  size = "lg",
  variant = "outline",
  label = "Pay with Maison Credit",
  disabled = false,
}: BuyWithMaisonCreditButtonProps) {
  const [isLoading, setIsLoading] = useState(false)

  const handleClick = async () => {
    const input = getInput()
    if (!input) return

    setIsLoading(true)
    try {
      const result = await startMaisonCreditCheckout(input)
      if (!result.ok) {
        if ("needsLogin" in result) {
          window.location.assign("/auth/login?returnTo=/checkout")
          return
        }
        toast.error(result.error)
        setIsLoading(false)
        return
      }
      // Hand off to Maison's own authorization endpoint. The PAR
      // request_uri travels in the URL we just built; the
      // authorization_details payload stays server-side.
      window.location.href = result.redirect_url
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not start Maison Credit checkout")
      setIsLoading(false)
    }
  }

  return (
    <Button
      type="button"
      size={size}
      variant={variant}
      className={className}
      onClick={handleClick}
      disabled={disabled || isLoading}
    >
      {isLoading ? (
        <>
          <Spinner className="mr-2" />
          Redirecting...
        </>
      ) : (
        label
      )}
    </Button>
  )
}
