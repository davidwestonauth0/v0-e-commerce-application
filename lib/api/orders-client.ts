import "server-only"
import { auth0 } from "@/lib/auth0"
import type { Order, OrderItem, CartItem } from "@/lib/types"

export interface OrderWithItems extends Order {
  order_items: OrderItem[]
}

export interface CreateOrderInput {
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
}

const APP_BASE_URL =
  process.env.APP_BASE_URL ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000")

async function getFetcher() {
  if (!auth0) {
    throw new Error("Auth0 is not configured")
  }
  return auth0.createFetcher(undefined, { baseUrl: APP_BASE_URL })
}

// oauth4webapi throws WWWAuthenticateChallengeError before returning the
// Response when a protected resource responds with a WWW-Authenticate header.
// The default message ("server responded with a challenge in the
// WWW-Authenticate HTTP Header") is useless on its own — the *actual* reason
// is in the parsed challenge map exposed as `.cause`. Surface that instead.
function describeChallengeError(err: unknown): string | null {
  if (!err || typeof err !== "object") return null
  const e = err as {
    name?: string
    code?: string
    cause?: unknown
  }
  if (e.name !== "WWWAuthenticateChallengeError") return null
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
  const fetcher = await getFetcher()
  let res: Response
  try {
    res = await fetcher.fetchWithAuth("/api/orders", {
      method: "GET",
      headers: { Accept: "application/json" },
    })
  } catch (err) {
    const detail = describeChallengeError(err)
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
  const fetcher = await getFetcher()
  let res: Response
  try {
    res = await fetcher.fetchWithAuth("/api/orders", {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(input),
    })
  } catch (err) {
    const detail = describeChallengeError(err)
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
