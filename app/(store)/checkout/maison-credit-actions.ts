"use server"

import { cookies } from "next/headers"
import { auth0 } from "@/lib/auth0"
import { getMaisonCreditConfig } from "@/lib/maison-credit/config"
import { buildAuthorizationDetails } from "@/lib/maison-credit/authorization-details"
import { buildAuthorizeRedirectUrl, pushAuthorizationRequest } from "@/lib/maison-credit/par"
import {
  MAISON_CREDIT_COOKIE_OPTIONS,
  MAISON_CREDIT_STATE_COOKIE,
  encodeFlowState,
  generateRandom,
  pkceChallenge,
  type MaisonCreditFlowState,
  type MaisonCreditShippingAddress,
} from "@/lib/maison-credit/state"
import { createDpopProof, generateDpopKeypair } from "@/lib/maison-credit/dpop"
import type { CartItem } from "@/lib/types"

// Maison's own identity as a retailer under this mechanism — surfaced to
// the customer during consent as the merchant name, exactly like any
// third-party retailer (e.g. Veridian) offering "Pay with Maison Credit"
// sets its own value here.
const RETAILER = { id: "maison", name: "Maison" }

export interface StartMaisonCreditCheckoutInput {
  items: CartItem[]
  shipping_address?: MaisonCreditShippingAddress | null
}

export type StartMaisonCreditCheckoutResult =
  | { ok: true; redirect_url: string }
  | { ok: false; needsLogin: true }
  | { ok: false; error: string }

// Requires a signed-in session — this authorizes a purchase against the
// customer's OWN existing Maison Credit facility, which a guest doesn't
// have yet (mirrors the sign-in requirement the checkout form enforces
// before rendering this option at all — this is the server-side guard).
export async function startMaisonCreditCheckout(
  input: StartMaisonCreditCheckoutInput,
): Promise<StartMaisonCreditCheckoutResult> {
  if (!auth0) return { ok: false, error: "Auth0 is not configured" }
  const session = await auth0.getSession()
  if (!session?.user) return { ok: false, needsLogin: true }

  const config = getMaisonCreditConfig()
  if (!config) {
    return { ok: false, error: "Maison Credit is not configured." }
  }
  if (!input.items.length) {
    return { ok: false, error: "Cart is empty" }
  }

  const appBaseUrl = process.env.APP_BASE_URL || "http://localhost:3000"
  const authorizationDetails = buildAuthorizationDetails({
    items: input.items,
    appBaseUrl,
    retailer: RETAILER,
  })

  const state = generateRandom(24)
  const nonce = generateRandom(16)
  const code_verifier = generateRandom(32)
  const code_challenge = pkceChallenge(code_verifier)
  const dpopKeypair = generateDpopKeypair()

  const parParams: Record<string, string> = {
    response_type: "code",
    client_id: config.clientId,
    redirect_uri: config.redirectUri,
    scope: config.scope,
    state,
    nonce,
    code_challenge,
    code_challenge_method: "S256",
    authorization_details: JSON.stringify([authorizationDetails]),
    // Belt-and-braces: even servers that don't read the DPoP header on PAR
    // honour the dpop_jkt parameter (RFC 9449 §10.1) to pre-bind the
    // eventual access token to this key's thumbprint.
    dpop_jkt: dpopKeypair.jkt,
  }
  if (config.audience) {
    parParams.audience = config.audience
  }

  let requestUri: string
  try {
    const par = await pushAuthorizationRequest(
      config,
      parParams,
      (dpopNonce) =>
        createDpopProof(dpopKeypair, {
          htm: "POST",
          htu: config.parEndpoint,
          nonce: dpopNonce,
        }),
    )
    requestUri = par.request_uri
  } catch (err) {
    const message = err instanceof Error ? err.message : "Maison Credit PAR failed"
    return { ok: false, error: message }
  }

  const flow: MaisonCreditFlowState = {
    state,
    nonce,
    code_verifier,
    items: input.items,
    email: session.user.email ?? null,
    shipping_address: input.shipping_address ?? null,
    return_to: "/order-confirmation",
    iat: Math.floor(Date.now() / 1000),
    dpop_private_jwk: dpopKeypair.privateJwk,
    dpop_jkt: dpopKeypair.jkt,
  }

  const cookieStore = await cookies()
  cookieStore.set(MAISON_CREDIT_STATE_COOKIE, encodeFlowState(flow), MAISON_CREDIT_COOKIE_OPTIONS)

  return {
    ok: true,
    redirect_url: buildAuthorizeRedirectUrl(config, requestUri),
  }
}
