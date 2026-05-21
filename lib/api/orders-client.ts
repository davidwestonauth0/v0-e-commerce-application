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
  // The SDK's fetcher only sends DPoP when the stored tokenSet has
  // `token_type: "DPoP"`. Some Auth0 tenants return DPoP-bound tokens
  // (cnf.jkt set on the JWT) without populating that field, in which case
  // the fetcher silently downgrades to Bearer and the resource server
  // rejects the request. Returning the token as a *string* takes the
  // fetcher's other branch, which uses the configured DPoP handle directly
  // and never inspects token_type.
  const auth0Client = auth0
  return auth0Client.createFetcher(undefined, {
    baseUrl: APP_BASE_URL,
    getAccessToken: async (opts) => {
      const tokenSet = await auth0Client.getAccessToken(opts)
      return tokenSet.token
    },
  })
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
  const fetcher = await getFetcher()
  let res: Response
  try {
    res = await fetcher.fetchWithAuth("/api/orders", {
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
  const fetcher = await getFetcher()
  let res: Response
  try {
    res = await fetcher.fetchWithAuth("/api/orders", {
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
