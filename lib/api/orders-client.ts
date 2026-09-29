import "server-only"
import { DPoP, protectedResourceRequest, isDPoPNonceError, allowInsecureRequests } from "oauth4webapi"
import { auth0 } from "@/lib/auth0"
import { getWebDpopKeyPair } from "@/lib/dpop"
import type { Order, OrderItem } from "@/lib/types"

export interface OrderWithItems extends Order {
  order_items: OrderItem[]
}

export interface CreateOrderInput {
  items: Array<{
    product_id: string
    product_name: string
    product_sku: string
    quantity: number
    size?: string | null
    color?: string | null
    unit_price: number
  }>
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

const APP_BASE_URL =
  process.env.APP_BASE_URL ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000")

// We deliberately bypass auth0.createFetcher / fetchWithAuth here.
// The SDK's fetcher decides whether to send a DPoP proof by checking
// `tokenSet.token_type === "DPoP"`. Auth0 doesn't always populate
// token_type even when it issues a DPoP-bound access token (cnf.jkt set
// on the JWT), in which case the fetcher silently sends Bearer and the
// resource server rejects the request. Worse, createFetcher's
// `{ ...options, getAccessToken }` overrides any user-supplied
// getAccessToken with the SDK's default — so the natural workaround
// (return the token as a string) doesn't work.
//
// Instead we drive oauth4webapi's protectedResourceRequest directly with
// the DPoP key pair we already have for /authorize. The token's cnf.jkt
// matches the proof's JWK thumbprint, so the resource server accepts it.
async function callOrdersApi(
  path: string,
  init: { method: string; headers?: Record<string, string>; body?: string },
): Promise<Response> {
  if (!auth0) {
    throw new Error("Auth0 is not configured")
  }
  let accessToken: string
  try {
    const tokenSet = await auth0.getAccessToken()
    if (!tokenSet?.token) {
      throw new Error(
        "Auth0 returned an empty access token. The session likely needs to be refreshed via re-authentication.",
      )
    }
    accessToken = tokenSet.token
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    throw new Error(`Could not obtain access token from Auth0 session: ${detail}`)
  }
  const keyPair = await getWebDpopKeyPair()
  // oauth4webapi's DPoP() only consumes the clockSkew symbol off the client
  // arg; we have no skew to declare, so an empty object is fine. The cast
  // narrows away unrelated Client fields the type expects.
  const dpop = DPoP(
    {} as Parameters<typeof DPoP>[0],
    { publicKey: keyPair.publicKey, privateKey: keyPair.privateKey },
  )

  const url = new URL(path, APP_BASE_URL)
  const headers = new Headers(init.headers)

  const options: Parameters<typeof protectedResourceRequest>[5] = { DPoP: dpop }
  if (url.protocol === "http:") {
    // eslint-disable-next-line @typescript-eslint/no-deprecated
    options[allowInsecureRequests] = true
  }

  const send = () =>
    protectedResourceRequest(
      accessToken,
      init.method,
      url,
      headers,
      init.body,
      options,
    )

  try {
    return await send()
  } catch (err) {
    // If the resource server demands a fresh DPoP nonce, the handle has
    // now learned it — retry once.
    if (isDPoPNonceError(err)) {
      return await send()
    }
    throw err
  }
}

// oauth4webapi throws WWWAuthenticateChallengeError before returning the
// Response when a protected resource responds with a WWW-Authenticate header.
// The default message ("server responded with a challenge in the
// WWW-Authenticate HTTP Header") is useless on its own — the *actual* reason
// lives in (a) the response JSON body (our 401 emits `{ error, error_description }`)
// and (b) the parsed challenges in `err.cause`. Try the body first since it's
// authored by us and richer; fall back to challenge parsing.
async function describeChallengeError(err: unknown): Promise<string | null> {
  if (!err || typeof err !== "object") return null
  const e = err as {
    name?: string
    code?: string
    cause?: unknown
    response?: Response
  }
  // Detect via either the stable code constant or the class name. `code` is
  // preferable because bundler minification can rename classes.
  const isChallenge =
    e.code === "OAUTH_WWW_AUTHENTICATE_CHALLENGE" ||
    e.name === "WWWAuthenticateChallengeError"
  if (!isChallenge) return null

  // Prefer the JSON body. oauth4webapi guarantees bodyUsed=false on the
  // attached response.
  if (e.response && !e.response.bodyUsed) {
    try {
      const body = (await e.response.clone().json()) as {
        error?: string
        error_description?: string
      }
      if (body.error || body.error_description) {
        return [body.error, body.error_description].filter(Boolean).join(" — ")
      }
    } catch {
      // body wasn't JSON — fall through to challenge parsing
    }
  }

  const challenges = Array.isArray(e.cause) ? e.cause : null
  if (!challenges) return null
  for (const challenge of challenges as Array<{
    scheme?: string
    parameters?: Map<string, string> | Record<string, string>
  }>) {
    const params = challenge.parameters
    const get = (key: string) =>
      params instanceof Map
        ? params.get(key)
        : (params as Record<string, string> | undefined)?.[key]
    const error = get("error")
    const description = get("error_description")
    if (error || description) {
      return [challenge.scheme, error, description].filter(Boolean).join(" — ")
    }
  }
  return null
}

export async function listOrdersForCurrentUser(): Promise<OrderWithItems[]> {
  let res: Response
  try {
    res = await callOrdersApi("/api/orders", {
      method: "GET",
      headers: { Accept: "application/json" },
    })
  } catch (err) {
    const detail = await describeChallengeError(err)
    if (detail) throw new Error(`Failed to fetch orders: ${detail}`)
    throw err
  }
  if (!res.ok) {
    throw new Error(`Failed to fetch orders: ${res.status} ${res.statusText}`)
  }
  const json = (await res.json()) as { data: OrderWithItems[] }
  return json.data ?? []
}

export async function createOrder(input: CreateOrderInput): Promise<Order> {
  let res: Response
  try {
    res = await callOrdersApi("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(input),
    })
  } catch (err) {
    const detail = await describeChallengeError(err)
    if (detail) throw new Error(`Failed to create order: ${detail}`)
    throw err
  }
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`
    try {
      const body = (await res.json()) as { error?: string; error_description?: string }
      message = body.error_description || body.error || message
    } catch {
      // body wasn't JSON; keep default message
    }
    throw new Error(`Failed to create order: ${message}`)
  }
  const json = (await res.json()) as { data: Order }
  return json.data
}

export async function updateOrderDeliveryDate(
  orderNumber: string,
  estimatedDeliveryDate: string,
): Promise<Order> {
  let res: Response
  try {
    res = await callOrdersApi(`/api/orders/${encodeURIComponent(orderNumber)}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ estimated_delivery_date: estimatedDeliveryDate }),
    })
  } catch (err) {
    const detail = await describeChallengeError(err)
    if (detail) throw new Error(`Failed to update delivery date: ${detail}`)
    throw err
  }
  if (!res.ok) {
    let message = `${res.status} ${res.statusText}`
    try {
      const body = (await res.json()) as { error?: string; error_description?: string }
      message = body.error_description || body.error || message
    } catch {
      // body wasn't JSON; keep default message
    }
    throw new Error(`Failed to update delivery date: ${message}`)
  }
  const json = (await res.json()) as { data: Order }
  return json.data
}
