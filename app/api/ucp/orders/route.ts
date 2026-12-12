import { NextResponse } from "next/server"
import { verifyUcpRequest } from "@/lib/ucp/auth"
import { ucpCorsHeaders } from "@/lib/ucp/config"
import { ucpListOrders } from "@/lib/ucp/orders-client"

export async function GET(request: Request) {
  const verified = await verifyUcpRequest(request, ["dev.ucp.shopping.order:read"])
  if (!verified.ok) return verified.response

  if (verified.access.isGuestM2M) {
    return NextResponse.json(
      { error: "shopper_required", message: "Order history requires a linked shopper account." },
      { status: 403, headers: ucpCorsHeaders },
    )
  }

  try {
    const orders = await ucpListOrders(verified.access.rawToken)
    return NextResponse.json({ data: orders }, { status: 200, headers: ucpCorsHeaders })
  } catch (err) {
    return NextResponse.json(
      {
        error: "upstream_error",
        message: err instanceof Error ? err.message : "Failed to load orders",
      },
      { status: 502, headers: ucpCorsHeaders },
    )
  }
}

export async function OPTIONS() {
  return new Response(null, { status: 200, headers: ucpCorsHeaders })
}
