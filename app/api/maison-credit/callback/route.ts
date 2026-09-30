import { NextResponse, type NextRequest } from "next/server"
import { cookies } from "next/headers"
import { getMaisonCreditConfig } from "@/lib/maison-credit/config"
import { exchangeCodeForToken } from "@/lib/maison-credit/par"
import {
  MAISON_CREDIT_COOKIE_OPTIONS,
  MAISON_CREDIT_STATE_COOKIE,
  decodeFlowState,
} from "@/lib/maison-credit/state"
import { createDpopProof, jwkThumbprint, type DpopPublicJwk } from "@/lib/maison-credit/dpop"
import { getUser } from "@/lib/auth0"
import { createClient } from "@/lib/supabase/server"
import { roundCurrency } from "@/lib/utils"

// Not excluded from proxy.ts's Auth0 middleware — unlike api/orders or
// api/kiosk (bearer-token/DPoP-authenticated, no cookie session to touch),
// this callback relies on the customer's own existing Maison session
// cookie (getUser() below), so letting auth0.middleware() run here as
// normal is correct, not something to work around.
function generateOrderNumber(): string {
  const ts = Date.now().toString(36).toUpperCase()
  const rand = Math.random().toString(36).slice(2, 6).toUpperCase()
  return `ORD-${ts}-${rand}`
}

function errorRedirect(base: URL, code: string, description: string): NextResponse {
  const url = new URL("/auth/error", base)
  url.searchParams.set("error", code)
  url.searchParams.set("error_description", description)
  return NextResponse.redirect(url)
}

export async function GET(request: NextRequest) {
  const base = new URL(request.url)
  const params = base.searchParams

  const config = getMaisonCreditConfig()
  if (!config) {
    return errorRedirect(base, "maison_credit_not_configured", "Maison Credit is not configured.")
  }

  const cookieStore = await cookies()
  const cookieValue = cookieStore.get(MAISON_CREDIT_STATE_COOKIE)?.value
  // Always clear the flow cookie — single-use.
  cookieStore.set(MAISON_CREDIT_STATE_COOKIE, "", { ...MAISON_CREDIT_COOKIE_OPTIONS, maxAge: 0 })

  const flow = cookieValue ? decodeFlowState(cookieValue) : null
  if (!flow) {
    return errorRedirect(
      base,
      "invalid_state",
      "Maison Credit authorization session expired or was tampered with.",
    )
  }

  if (params.get("error")) {
    return errorRedirect(
      base,
      params.get("error") || "authorization_failed",
      params.get("error_description") || "Maison declined the authorization.",
    )
  }

  const returnedState = params.get("state")
  if (!returnedState || returnedState !== flow.state) {
    return errorRedirect(base, "state_mismatch", "OAuth state mismatch on Maison Credit callback.")
  }

  const code = params.get("code")
  if (!code) {
    return errorRedirect(base, "missing_code", "Maison did not return an authorization code.")
  }

  // Rehydrate the per-flow DPoP keypair so the token-endpoint proof is
  // signed with the same key whose thumbprint Auth0 already saw on the PAR
  // request. Mismatched thumbprints would yield `invalid_dpop_proof`.
  const privateJwk = flow.dpop_private_jwk
  const publicJwk: DpopPublicJwk = {
    kty: privateJwk.kty,
    crv: privateJwk.crv,
    x: privateJwk.x,
    y: privateJwk.y,
  }
  const dpopKeypair = { privateJwk, publicJwk }

  let token
  try {
    token = await exchangeCodeForToken(config, code, flow.code_verifier, (dpopNonce) =>
      createDpopProof(dpopKeypair, {
        htm: "POST",
        htu: config.tokenEndpoint,
        nonce: dpopNonce,
      }),
    )
  } catch (err) {
    const message = err instanceof Error ? err.message : "Token exchange failed"
    return errorRedirect(base, "token_exchange_failed", message)
  }

  // Sanity-check the AS handed us a DPoP-bound token, not a bearer.
  if (token.token_type && token.token_type.toLowerCase() !== "dpop") {
    return errorRedirect(
      base,
      "token_not_dpop_bound",
      `Expected DPoP-bound token, got token_type=${token.token_type}`,
    )
  }

  // Create the order now that Maison has authorized the credit purchase
  // against itself. This flow requires sign-in up front
  // (maison-credit-actions.ts), so a customer always exists by this point.
  const supabase = await createClient()
  const user = await getUser()
  if (!user?.sub) {
    return errorRedirect(base, "session_expired", "Your session expired during checkout.")
  }

  const items = flow.items
  const subtotal = roundCurrency(items.reduce((sum, item) => sum + item.unit_price * item.quantity, 0))
  const tax = roundCurrency(subtotal * 0.2)
  const shipping = subtotal >= 100 ? 0 : 4.99
  const total = roundCurrency(subtotal + tax + shipping)
  const order_number = generateOrderNumber()

  const notesPayload = {
    payment_method: "maison_credit",
    maison_credit: {
      authorized: true,
      authorization_details: token.authorization_details ?? null,
      scope: token.scope ?? null,
      // Don't persist the access_token in plain notes; in a real
      // integration it would go in a secure server-side store.
      token_type: token.token_type,
      dpop: {
        // RFC 9449: confirms the access token is sender-constrained to
        // the public key whose thumbprint matches `jkt`.
        jkt: flow.dpop_jkt,
        // Recompute the thumbprint from the JWK we actually used, so
        // tampering with `dpop_jkt` in the cookie surfaces here.
        verified_jkt: jwkThumbprint(publicJwk),
      },
    },
  }

  try {
    const { data: customer, error: customerError } = await supabase
      .from("customers")
      .select("id")
      .eq("auth0_user_id", user.sub)
      .maybeSingle()

    let customerId = customer?.id ?? null
    if (customerError) throw customerError
    if (!customerId) {
      const { data: created, error: createErr } = await supabase
        .from("customers")
        .insert({
          auth0_user_id: user.sub,
          email: flow.email ?? (user.email as string | undefined) ?? null,
          first_name: flow.shipping_address?.first_name ?? null,
          last_name: flow.shipping_address?.last_name ?? null,
        })
        .select("id")
        .single()
      if (createErr) throw createErr
      customerId = created.id
    }

    let shippingAddressId: string | null = null
    if (flow.shipping_address) {
      const { data: address, error: addressError } = await supabase
        .from("addresses")
        .insert({
          customer_id: customerId,
          type: "shipping",
          ...flow.shipping_address,
        })
        .select("id")
        .single()
      if (addressError) throw addressError
      shippingAddressId = address.id
    }

    const { data: order, error: orderErr } = await supabase
      .from("orders")
      .insert({
        order_number,
        customer_id: customerId,
        status: "confirmed",
        subtotal,
        tax,
        shipping_cost: shipping,
        total,
        currency: "GBP",
        shipping_address_id: shippingAddressId,
        billing_address_id: shippingAddressId,
        shipping_method: "standard",
        payment_status: "maison_credit",
        notes: JSON.stringify(notesPayload),
      })
      .select("id, order_number")
      .single()

    if (orderErr || !order) throw orderErr ?? new Error("Failed to create order")

    const orderItems = items.map((item) => ({
      order_id: order.id,
      product_id: item.product_id,
      product_name: item.product_name,
      product_sku: item.product_sku,
      quantity: item.quantity,
      size: item.size,
      color: item.color,
      unit_price: item.unit_price,
      total_price: roundCurrency(item.unit_price * item.quantity),
    }))

    const { error: itemsErr } = await supabase.from("order_items").insert(orderItems)
    if (itemsErr) throw itemsErr

    const target = new URL(flow.return_to || "/order-confirmation", base)
    target.searchParams.set("order", order.order_number)
    target.searchParams.set("paid_with", "maison")
    return NextResponse.redirect(target)
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to record order"
    return errorRedirect(base, "order_creation_failed", message)
  }
}
