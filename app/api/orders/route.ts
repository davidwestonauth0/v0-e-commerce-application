import { NextResponse } from "next/server"
import { revalidatePath } from "next/cache"
import { createClient } from "@/lib/supabase/server"
import {
  tryVerifyOrdersAccess,
  requireScope,
  OrdersAuthError,
} from "@/lib/api/auth-orders"
import type { CartItem } from "@/lib/types"
import { estimatedDeliveryDate, roundCurrency } from "@/lib/utils"

function generateOrderNumber(): string {
  const timestamp = Date.now().toString(36).toUpperCase()
  const random = Math.random().toString(36).substring(2, 6).toUpperCase()
  return `ORD-${timestamp}-${random}`
}

export async function GET(request: Request) {
  const access = await tryVerifyOrdersAccess(request)
  if (access instanceof Response) return access

  try {
    requireScope(access, "orders:read")
  } catch (err) {
    if (err instanceof OrdersAuthError) return err.toResponse()
    throw err
  }

  const supabase = await createClient()

  const { data: customer } = await supabase
    .from("customers")
    .select("id")
    .eq("auth0_user_id", access.sub)
    .single()

  if (!customer) {
    return NextResponse.json({ data: [] })
  }

  const { data: orders, error } = await supabase
    .from("orders")
    .select(`
      *,
      order_items (*),
      shipping_address:addresses!shipping_address_id (*)
    `)
    .eq("customer_id", customer.id)
    .order("created_at", { ascending: false })

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ data: orders })
}

export async function POST(request: Request) {
  const access = await tryVerifyOrdersAccess(request)
  if (access instanceof Response) return access

  try {
    requireScope(access, "orders:write")
  } catch (err) {
    if (err instanceof OrdersAuthError) return err.toResponse()
    throw err
  }

  const body = await request.json()
  const { items, shipping_address, delivery_method, collection_date } = body as {
    items: CartItem[]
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
    delivery_method?: "ship" | "collect_in_store"
    collection_date?: string
  }

  if (!items || items.length === 0) {
    return NextResponse.json({ error: "No items in order" }, { status: 400 })
  }

  const isCollectInStore = delivery_method === "collect_in_store"
  if (isCollectInStore && !/^\d{4}-\d{2}-\d{2}$/.test(collection_date ?? "")) {
    return NextResponse.json(
      { error: "collection_date must be a YYYY-MM-DD date when delivery_method is collect_in_store" },
      { status: 400 },
    )
  }

  const supabase = await createClient()

  let customerId: string
  const { data: existingCustomer } = await supabase
    .from("customers")
    .select("id")
    .eq("auth0_user_id", access.sub)
    .single()

  if (existingCustomer) {
    customerId = existingCustomer.id
  } else {
    const tokenEmail = (access.payload.email as string | undefined) ?? null
    const { data: newCustomer, error: customerError } = await supabase
      .from("customers")
      .insert({
        auth0_user_id: access.sub,
        email: tokenEmail,
        first_name: shipping_address.first_name,
        last_name: shipping_address.last_name,
      })
      .select("id")
      .single()

    if (customerError) {
      return NextResponse.json({ error: customerError.message }, { status: 500 })
    }
    customerId = newCustomer.id
  }

  const { data: address, error: addressError } = await supabase
    .from("addresses")
    .insert({
      customer_id: customerId,
      type: "shipping",
      ...shipping_address,
    })
    .select("id")
    .single()

  if (addressError) {
    return NextResponse.json({ error: addressError.message }, { status: 500 })
  }

  const subtotal = roundCurrency(items.reduce((sum, item) => sum + item.unit_price * item.quantity, 0))
  const tax = roundCurrency(subtotal * 0.2)
  const shipping_cost = isCollectInStore ? 0 : subtotal >= 100 ? 0 : 4.99
  const total = roundCurrency(subtotal + tax + shipping_cost)

  const { data: order, error: orderError } = await supabase
    .from("orders")
    .insert({
      order_number: generateOrderNumber(),
      customer_id: customerId,
      status: "confirmed",
      subtotal,
      tax,
      shipping_cost,
      total,
      shipping_address_id: address.id,
      billing_address_id: address.id,
      shipping_method: isCollectInStore ? "collect_in_store" : "standard",
      collection_date: isCollectInStore ? collection_date : null,
      estimated_delivery_date: isCollectInStore ? null : estimatedDeliveryDate(),
      payment_status: "paid",
    })
    .select("*")
    .single()

  if (orderError) {
    return NextResponse.json({ error: orderError.message }, { status: 500 })
  }

  const orderItems = items.map((item) => ({
    order_id: order.id,
    product_id: item.product_id,
    product_name: item.product_name,
    product_sku: item.product_sku,
    quantity: item.quantity,
    size: item.size,
    color: item.color,
    unit_price: item.unit_price,
    total_price: item.unit_price * item.quantity,
  }))

  const { error: itemsError } = await supabase.from("order_items").insert(orderItems)
  if (itemsError) {
    return NextResponse.json({ error: itemsError.message }, { status: 500 })
  }

  for (const item of items) {
    try {
      await supabase.rpc("decrement_stock", {
        product_id: item.product_id,
        quantity: item.quantity,
      })
    } catch {
      // RPC missing — skip.
    }
  }

  revalidatePath("/account")

  return NextResponse.json({ data: order })
}
