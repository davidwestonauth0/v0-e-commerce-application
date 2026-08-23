import { NextResponse } from "next/server"
import { revalidatePath } from "next/cache"
import { createClient } from "@/lib/supabase/server"
import { tryVerifyOrdersAccess, requireScope, OrdersAuthError } from "@/lib/api/auth-orders"

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ order_number: string }> },
) {
  const access = await tryVerifyOrdersAccess(request)
  if (access instanceof Response) return access

  try {
    requireScope(access, "orders:write")
  } catch (err) {
    if (err instanceof OrdersAuthError) return err.toResponse()
    throw err
  }

  const { order_number } = await params
  const body = await request.json()
  const { estimated_delivery_date } = body as { estimated_delivery_date?: string }

  if (!estimated_delivery_date || !DATE_PATTERN.test(estimated_delivery_date)) {
    return NextResponse.json(
      { error: "estimated_delivery_date must be a YYYY-MM-DD date" },
      { status: 400 },
    )
  }

  const supabase = await createClient()

  const { data: customer } = await supabase
    .from("customers")
    .select("id")
    .eq("auth0_user_id", access.sub)
    .single()

  if (!customer) {
    return NextResponse.json({ error: "Order not found" }, { status: 404 })
  }

  // Scoped to this customer in the query itself, not filtered afterward —
  // an order_number that exists but belongs to someone else updates nothing.
  const { data: order, error } = await supabase
    .from("orders")
    .update({ estimated_delivery_date })
    .eq("order_number", order_number)
    .eq("customer_id", customer.id)
    .select("*")
    .maybeSingle()

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  if (!order) {
    return NextResponse.json({ error: "Order not found" }, { status: 404 })
  }

  revalidatePath("/account")

  return NextResponse.json({ data: order })
}
