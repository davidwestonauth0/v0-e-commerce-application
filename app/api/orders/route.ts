import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"
import { auth0 } from "@/lib/auth0"
import type { CartItem } from "@/lib/types"

function generateOrderNumber(): string {
  const timestamp = Date.now().toString(36).toUpperCase()
  const random = Math.random().toString(36).substring(2, 6).toUpperCase()
  return `ORD-${timestamp}-${random}`
}

export async function GET() {
  if (!auth0) {
    return NextResponse.json({ error: "Auth0 not configured" }, { status: 503 })
  }
  
  const session = await auth0.getSession()
  
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  
  const supabase = await createClient()
  
  // Find customer by Auth0 user ID
  const { data: customer } = await supabase
    .from("customers")
    .select("id")
    .eq("auth0_user_id", session.user.sub)
    .single()
  
  if (!customer) {
    return NextResponse.json({ data: [] })
  }
  
  const { data: orders, error } = await supabase
    .from("orders")
    .select(`
      *,
      order_items (*)
    `)
    .eq("customer_id", customer.id)
    .order("created_at", { ascending: false })
  
  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  
  return NextResponse.json({ data: orders })
}

export async function POST(request: Request) {
  const body = await request.json()
  const { items, shipping_address, email, guest_session_id } = body as {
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
    email: string
    guest_session_id?: string
  }
  
  if (!items || items.length === 0) {
    return NextResponse.json({ error: "No items in order" }, { status: 400 })
  }
  
  const supabase = await createClient()
  const session = auth0 ? await auth0.getSession() : null
  
  let customerId: string | null = null
  
  // Check if user is logged in
  if (session?.user) {
    // Find or create customer
    const { data: existingCustomer } = await supabase
      .from("customers")
      .select("id")
      .eq("auth0_user_id", session.user.sub)
      .single()
    
    if (existingCustomer) {
      customerId = existingCustomer.id
    } else {
      const { data: newCustomer, error: customerError } = await supabase
        .from("customers")
        .insert({
          auth0_user_id: session.user.sub,
          email: session.user.email || email,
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
  } else {
    // Guest checkout
    const { data: guestCustomer, error: guestError } = await supabase
      .from("customers")
      .insert({
        email,
        first_name: shipping_address.first_name,
        last_name: shipping_address.last_name,
        is_guest: true,
        guest_session_id,
      })
      .select("id")
      .single()
    
    if (guestError) {
      return NextResponse.json({ error: guestError.message }, { status: 500 })
    }
    customerId = guestCustomer.id
  }
  
  // Create address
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
  
  // Calculate totals
  const subtotal = items.reduce((sum, item) => sum + item.unit_price * item.quantity, 0)
  const tax = subtotal * 0.08 // 8% tax
  const shipping_cost = subtotal >= 100 ? 0 : 9.99 // Free shipping over $100
  const total = subtotal + tax + shipping_cost
  
  // Create order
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
      shipping_method: "standard",
      payment_status: "paid",
    })
    .select("*")
    .single()
  
  if (orderError) {
    return NextResponse.json({ error: orderError.message }, { status: 500 })
  }
  
  // Create order items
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
  
  const { error: itemsError } = await supabase
    .from("order_items")
    .insert(orderItems)
  
  if (itemsError) {
    return NextResponse.json({ error: itemsError.message }, { status: 500 })
  }
  
  // Update product stock
  for (const item of items) {
    try {
      await supabase.rpc("decrement_stock", {
        product_id: item.product_id,
        quantity: item.quantity,
      })
    } catch {
      // If RPC doesn't exist, just skip stock update
    }
  }
  
  return NextResponse.json({ data: order })
}
