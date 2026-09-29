import "server-only"
import { createClient } from "@/lib/supabase/server"
import { updateUserAddress } from "@/lib/auth0-management"
import { estimatedDeliveryDate, roundCurrency } from "@/lib/utils"
import type { Order } from "@/lib/types"

function generateOrderNumber(): string {
  const timestamp = Date.now().toString(36).toUpperCase()
  const random = Math.random().toString(36).substring(2, 6).toUpperCase()
  return `ORD-${timestamp}-${random}`
}

export interface GuestOrderItem {
  product_id: string
  product_name: string
  product_sku: string
  quantity: number
  size?: string | null
  color?: string | null
  unit_price: number
}

export interface GuestOrderInput {
  email: string
  items: GuestOrderItem[]
  shipping_address: {
    first_name: string
    last_name: string
    address_line1: string
    address_line2?: string
    city: string
    state: string
    postal_code: string
    country: string
  }
  guestSessionId?: string
  delivery_method?: "ship" | "collect_in_store"
  collection_date?: string
}

export interface GuestOrderResult {
  order_number: string
  guest_session_id: string
  total: number
}

export async function createGuestOrder(input: GuestOrderInput): Promise<GuestOrderResult> {
  const supabase = await createClient()
  const guestSessionId = input.guestSessionId ?? crypto.randomUUID()

  const { data: customer, error: customerError } = await supabase
    .from("customers")
    .insert({
      email: input.email,
      first_name: input.shipping_address.first_name,
      last_name: input.shipping_address.last_name,
      is_guest: true,
      guest_session_id: guestSessionId,
    })
    .select("id")
    .single()

  if (customerError || !customer) {
    throw new Error(`Failed to create guest customer: ${customerError?.message}`)
  }

  const { data: address, error: addressError } = await supabase
    .from("addresses")
    .insert({
      customer_id: customer.id,
      type: "shipping",
      ...input.shipping_address,
    })
    .select("id")
    .single()

  if (addressError || !address) {
    throw new Error(`Failed to create address: ${addressError?.message}`)
  }

  const isCollectInStore = input.delivery_method === "collect_in_store"

  const subtotal = roundCurrency(
    input.items.reduce((sum, item) => sum + item.unit_price * item.quantity, 0),
  )
  const tax = roundCurrency(subtotal * 0.2)
  const shipping_cost = isCollectInStore ? 0 : subtotal >= 100 ? 0 : 4.99
  const total = roundCurrency(subtotal + tax + shipping_cost)

  const { data: order, error: orderError } = await supabase
    .from("orders")
    .insert({
      order_number: generateOrderNumber(),
      customer_id: customer.id,
      status: "confirmed",
      subtotal,
      tax,
      shipping_cost,
      total,
      shipping_address_id: address.id,
      billing_address_id: address.id,
      shipping_method: isCollectInStore ? "collect_in_store" : "standard",
      collection_date: isCollectInStore ? input.collection_date : null,
      estimated_delivery_date: isCollectInStore ? null : estimatedDeliveryDate(),
      payment_status: "paid",
    })
    .select("id, order_number")
    .single()

  if (orderError || !order) {
    throw new Error(`Failed to create order: ${orderError?.message}`)
  }

  const orderItems = input.items.map((item) => ({
    order_id: order.id,
    product_id: item.product_id,
    product_name: item.product_name,
    product_sku: item.product_sku,
    quantity: item.quantity,
    size: item.size ?? null,
    color: item.color ?? null,
    unit_price: item.unit_price,
    total_price: item.unit_price * item.quantity,
  }))

  const { error: itemsError } = await supabase.from("order_items").insert(orderItems)
  if (itemsError) {
    throw new Error(`Failed to create order items: ${itemsError.message}`)
  }

  // Decrement stock (best-effort — don't fail the order if this errors)
  for (const item of input.items) {
    try {
      await supabase.rpc("decrement_stock", {
        product_id: item.product_id,
        quantity: item.quantity,
      })
    } catch {
      // ignore
    }
  }

  return { order_number: order.order_number, guest_session_id: guestSessionId, total }
}

// Carries the name and shipping address entered at guest checkout onto the
// new Auth0 profile — the guest already typed it once, no reason to ask
// again. Must run BEFORE the session-transfer redirect (i.e. while the
// caller still only has raw tokens, not yet an established SDK session):
// the tenant's Post-Login Action reads user_metadata at token-issuance time,
// so writing this after the session is already established means the
// freshly-minted ID token misses it until the next login. Looked up by
// guest_session_id directly — doesn't touch auth0_user_id, so it's safe to
// call before the order itself has been claimed.
export async function syncGuestProfileToAuth0(guestSid: string, auth0UserId: string): Promise<void> {
  const supabase = await createClient()

  const { data: customer } = await supabase
    .from("customers")
    .select("id")
    .eq("guest_session_id", guestSid)
    .eq("is_guest", true)
    .maybeSingle()
  if (!customer) return

  const { data: address } = await supabase
    .from("addresses")
    .select("first_name, last_name, address_line1, city, state, postal_code, country")
    .eq("customer_id", customer.id)
    .eq("type", "shipping")
    .limit(1)
    .maybeSingle()
  if (!address) return

  await updateUserAddress(auth0UserId, {
    givenName: address.first_name,
    familyName: address.last_name,
    street: address.address_line1,
    city: address.city,
    county: address.state,
    postcode: address.postal_code,
    country: address.country,
  })
}

// Looks up a guest order for display purposes only (e.g. the order
// confirmation page's "what happens next" copy) — scoped by guest_sid
// (from the httpOnly guest_sid cookie set at checkout), not by anything an
// attacker could otherwise guess alongside a public order number.
export async function getGuestOrder(orderNumber: string, guestSid: string): Promise<Order | null> {
  const supabase = await createClient()

  const { data: customer } = await supabase
    .from("customers")
    .select("id")
    .eq("guest_session_id", guestSid)
    .eq("is_guest", true)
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
