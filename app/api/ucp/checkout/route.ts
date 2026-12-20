import { NextResponse } from "next/server"
import { verifyUcpRequest } from "@/lib/ucp/auth"
import { ucpCorsHeaders } from "@/lib/ucp/config"
import { ucpCreateOrder } from "@/lib/ucp/orders-client"
import { createGuestOrder, type GuestOrderItem } from "@/lib/guest-orders"

interface UcpCheckoutPayload {
  email?: string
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
  delivery_method?: "ship" | "collect_in_store"
  collection_date?: string
}

export async function POST(request: Request) {
  const verified = await verifyUcpRequest(request, ["dev.ucp.shopping.checkout:manage"])
  if (!verified.ok) return verified.response

  let body: UcpCheckoutPayload
  try {
    body = (await request.json()) as UcpCheckoutPayload
  } catch {
    return NextResponse.json(
      { error: "invalid_request", message: "Invalid JSON body" },
      { status: 400, headers: ucpCorsHeaders },
    )
  }

  if (!Array.isArray(body.items) || body.items.length === 0 || !body.shipping_address) {
    return NextResponse.json(
      { error: "invalid_request", message: "items and shipping_address are required" },
      { status: 400, headers: ucpCorsHeaders },
    )
  }

  // Guarantee `product_sku` is always populated for Postgres NOT NULL constraint
  const normalizedItems: GuestOrderItem[] = body.items.map((item) => ({
    ...item,
    product_sku: item.product_sku || item.product_id,
  }))

  // M2M guest checkout path (client_credentials grant)
  if (verified.access.isGuestM2M) {
    if (!body.email) {
      return NextResponse.json(
        { error: "invalid_request", message: "Guest checkout requires an email address" },
        { status: 400, headers: ucpCorsHeaders },
      )
    }
    try {
      const order = await createGuestOrder({
        email: body.email,
        items: normalizedItems,
        shipping_address: body.shipping_address,
        delivery_method: body.delivery_method,
        collection_date: body.collection_date,
      })
      return NextResponse.json({ data: order, mode: "guest" }, { status: 201, headers: ucpCorsHeaders })
    } catch (err) {
      return NextResponse.json(
        { error: "checkout_error", message: err instanceof Error ? err.message : "Guest checkout failed" },
        { status: 500, headers: ucpCorsHeaders },
      )
    }
  }

  // Linked shopper checkout path (OBO Token Exchange -> /api/orders with DPoP)
  try {
    const order = await ucpCreateOrder(verified.access.rawToken, {
      items: normalizedItems,
      shipping_address: body.shipping_address,
    })
    return NextResponse.json({ data: order, mode: "shopper" }, { status: 201, headers: ucpCorsHeaders })
  } catch (err) {
    return NextResponse.json(
      {
        error: "upstream_error",
        message: err instanceof Error ? err.message : "Checkout failed",
      },
      { status: 502, headers: ucpCorsHeaders },
    )
  }
}

export async function OPTIONS() {
  return new Response(null, { status: 200, headers: ucpCorsHeaders })
}
