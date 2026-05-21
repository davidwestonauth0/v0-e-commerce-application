"use server"

import { createOrder, type CreateOrderInput } from "@/lib/api/orders-client"

export type SubmitOrderResult =
  | { ok: true; order_number: string }
  | { ok: false; needsStepUp: true }
  | { ok: false; needsLogin: true }
  | { ok: false; error: string }

export async function submitOrder(input: CreateOrderInput): Promise<SubmitOrderResult> {
  try {
    const order = await createOrder(input)
    return { ok: true, order_number: order.order_number }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to create order"
    if (/missing required scope/i.test(message)) {
      return { ok: false, needsStepUp: true }
    }
    // The orders client throws on any 401 from /api/orders, including the
    // Authorization-header missing case which means the user has no Orders
    // access token in their session at all. Same outcome when the SDK
    // can't produce an access token (no/expired refresh token, missing
    // session, etc.) — push the user back through login.
    if (
      /authorization header must be|access token validation failed|invalid_token|missing_session|missing_refresh_token|could not obtain access token|empty access token|user does not have an active session/i.test(
        message,
      )
    ) {
      return { ok: false, needsLogin: true }
    }
    return { ok: false, error: message }
  }
}
