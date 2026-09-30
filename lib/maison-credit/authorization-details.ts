import type { CartItem } from "@/lib/types"

/**
 * RFC 9396 (Rich Authorization Requests) authorization_details element
 * describing a credit-backed purchase a retailer wants Maison to authorize
 * on the user's behalf. Ported from v0-veridian's
 * lib/maison-credit/authorization-details.ts — same shape, same retailer
 * parameterization — since this repo is now ALSO a retailer under this
 * mechanism (Maison's own checkout offering "Pay with Maison Credit"
 * against itself), not just the authorization server receiving it from
 * others.
 *
 * Maison's authorization server is configured to recognize the
 * "maison_credit_purchase" type and surface its contents (retailer, line
 * items, total) to the user during consent.
 */
export interface MaisonCreditPurchaseAuthorizationDetails {
  type: "maison_credit_purchase"
  locations: string[]
  actions: ["initiate_payment"]
  merchant: {
    id: string
    name: string
  }
  amount: {
    value: string
    currency: string
  }
  breakdown: {
    subtotal: string
    shipping: string
    tax: string
    currency: string
  }
  items: Array<{
    product_id: string
    product_name: string
    sku: string
    quantity: number
    unit_price: string
    size: string | null
    color: string | null
  }>
}

interface BuildArgs {
  items: CartItem[]
  appBaseUrl: string
  resourceLocation?: string
  /** Which retailer is originating this purchase — surfaced to the user during consent as the merchant name. */
  retailer: {
    id: string
    name: string
  }
}

function money(n: number): string {
  return n.toFixed(2)
}

export function buildAuthorizationDetails(
  args: BuildArgs,
): MaisonCreditPurchaseAuthorizationDetails {
  const subtotal = args.items.reduce(
    (sum, item) => sum + item.unit_price * item.quantity,
    0,
  )
  const tax = subtotal * 0.2
  const shipping = subtotal >= 100 ? 0 : 4.99
  const total = subtotal + tax + shipping

  return {
    type: "maison_credit_purchase",
    locations: [args.resourceLocation ?? args.appBaseUrl],
    actions: ["initiate_payment"],
    merchant: args.retailer,
    amount: {
      value: money(total),
      currency: "GBP",
    },
    breakdown: {
      subtotal: money(subtotal),
      shipping: money(shipping),
      tax: money(tax),
      currency: "GBP",
    },
    items: args.items.map((item) => ({
      product_id: item.product_id,
      product_name: item.product_name,
      sku: item.product_sku,
      quantity: item.quantity,
      unit_price: money(item.unit_price),
      size: item.size,
      color: item.color,
    })),
  }
}
