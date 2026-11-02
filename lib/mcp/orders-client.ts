import "server-only"
import { decodeJwt } from "jose"
import { AUTH0_DOMAIN } from "@/lib/mcp/config"
import { getMcpDpopKeyPair, signDpopProof } from "@/lib/dpop"
import { logAgentClaims } from "@/lib/agent/debug-claims"
import { recordTokenExchange } from "@/lib/debug-token-log"

const ORDERS_AUDIENCE = process.env.ORDERS_AUDIENCE || ""
const APP_BASE_URL =
  process.env.APP_BASE_URL ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000")

interface ExchangedToken {
  accessToken: string
  expiresAt: number
}

const tokenCache = new Map<string, ExchangedToken>()

function cacheKey(userMcpToken: string): string {
  // Cache by token's sub+jti claims so the same user's repeated calls reuse the
  // exchanged Orders token until it nears expiry.
  try {
    const claims = decodeJwt(userMcpToken)
    return `${claims.sub ?? ""}:${claims.jti ?? userMcpToken.slice(-32)}`
  } catch {
    return userMcpToken
  }
}

interface TokenEndpointResponse {
  access_token: string
  token_type: string
  expires_in: number
  scope?: string
  issued_token_type?: string
}

export class OrdersTokenExchangeError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
    this.name = "OrdersTokenExchangeError"
  }
}

async function exchangeUserTokenForOrders(userMcpToken: string): Promise<ExchangedToken> {
  if (!AUTH0_DOMAIN) {
    throw new OrdersTokenExchangeError("AUTH0_DOMAIN is not configured")
  }
  if (!ORDERS_AUDIENCE) {
    throw new OrdersTokenExchangeError("ORDERS_AUDIENCE is not configured")
  }

  const clientId = process.env.MCP_CLIENT_ID
  const clientSecret = process.env.MCP_CLIENT_SECRET
  if (!clientId || !clientSecret) {
    throw new OrdersTokenExchangeError(
      "MCP_CLIENT_ID and MCP_CLIENT_SECRET are required for the MCP → Orders token exchange",
    )
  }

  const cached = tokenCache.get(cacheKey(userMcpToken))
  if (cached && cached.expiresAt - 30_000 > Date.now()) {
    logAgentClaims("hop 2 reuse (cached) — MCP→Orders exchange", cached.accessToken)
    return cached
  }

  // Log what's actually being submitted as subject_token before the exchange
  // call — the only visibility we have when Auth0 rejects it (e.g. "The user
  // is not found") without echoing back which subject/actor it looked at.
  logAgentClaims("hop 2 subject_token — MCP→Orders exchange request", userMcpToken)

  const keyPair = await getMcpDpopKeyPair()
  const tokenUrl = `https://${AUTH0_DOMAIN}/oauth/token`
  const dpop = await signDpopProof({ keyPair, htm: "POST", htu: tokenUrl })

  // Auth0 will only put scopes into the exchanged token if we explicitly ask
  // for them. Without `scope` here, the Orders API responds with
  // "Missing required scope: orders:read". The user's MCP token has both
  // orders:* scopes, so requesting them is permitted by the token-exchange policy.
  const params = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
    subject_token: userMcpToken,
    subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
    requested_token_type: "urn:ietf:params:oauth:token-type:access_token",
    audience: ORDERS_AUDIENCE,
    scope: "orders:read orders:write",
    client_id: clientId,
    client_secret: clientSecret,
  })

  console.log("[orders-client] OBO exchange request:", {
    url: tokenUrl,
    grant_type: params.get("grant_type"),
    subject_token_type: params.get("subject_token_type"),
    requested_token_type: params.get("requested_token_type"),
    audience: params.get("audience"),
    scope: params.get("scope"),
    client_id: clientId,
    hasSubjectToken: Boolean(userMcpToken),
  })

  const res = await fetch(tokenUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
      DPoP: dpop,
    },
    body: params.toString(),
    cache: "no-store",
  })

  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`
    let rawBody = ""
    try {
      rawBody = await res.text()
      const body = JSON.parse(rawBody) as { error?: string; error_description?: string }
      detail = body.error_description || body.error || detail
    } catch {
      /* ignore */
    }
    console.error("[orders-client] OBO exchange failed response:", {
      status: res.status,
      statusText: res.statusText,
      body: rawBody,
    })
    throw new OrdersTokenExchangeError(
      `Token exchange failed: ${detail}`,
      res.status,
    )
  }

  const body = (await res.json()) as TokenEndpointResponse
  const exchanged: ExchangedToken = {
    accessToken: body.access_token,
    expiresAt: Date.now() + body.expires_in * 1000,
  }
  logAgentClaims("hop 2 mint — MCP→Orders exchange (MaisonMCPTools2)", exchanged.accessToken)
  try {
    recordTokenExchange({
      label: "MCP → Orders (OBO)",
      audience: ORDERS_AUDIENCE,
      scope: body.scope,
      subjectSub: decodeJwt(userMcpToken).sub as string | undefined,
      accessToken: exchanged.accessToken,
    })
  } catch {
    /* best-effort debug log only, never block the real exchange on this */
  }
  tokenCache.set(cacheKey(userMcpToken), exchanged)
  return exchanged
}

export interface OrdersApiCall {
  method: "GET" | "POST"
  path: string
  body?: unknown
}

export interface OrdersApiOrderItem {
  id: string
  product_name: string
  quantity: number
  size: string | null
  color: string | null
  unit_price: number
  total_price: number
}

export interface OrdersApiAddress {
  first_name: string
  last_name: string
  address_line1: string
  address_line2: string | null
  city: string
  state: string | null
  postal_code: string
  country: string
}

export interface OrdersApiOrder {
  id: string
  order_number: string
  status: string
  payment_status: string
  subtotal: number
  tax: number
  shipping_cost: number
  total: number
  created_at: string
  order_items: OrdersApiOrderItem[]
  shipping_address: OrdersApiAddress | null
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
}

export async function mcpListOrders(userMcpToken: string): Promise<OrdersApiOrder[]> {
  const json = await callOrdersApi<{ data: OrdersApiOrder[] }>(userMcpToken, {
    method: "GET",
    path: "/api/orders",
  })
  return json.data ?? []
}

export async function mcpFindOrderByNumber(
  userMcpToken: string,
  orderNumber: string,
): Promise<OrdersApiOrder | null> {
  const orders = await mcpListOrders(userMcpToken)
  return orders.find((o) => o.order_number === orderNumber) ?? null
}

export async function mcpCreateOrder(
  userMcpToken: string,
  input: CreateOrderInput,
): Promise<OrdersApiOrder> {
  const json = await callOrdersApi<{ data: OrdersApiOrder }>(userMcpToken, {
    method: "POST",
    path: "/api/orders",
    body: input,
  })
  return json.data
}

async function sendOrdersApiRequest<T>(
  call: OrdersApiCall,
  headers: Record<string, string>,
): Promise<T> {
  const url = `${APP_BASE_URL}${call.path}`
  let body: BodyInit | undefined
  if (call.body !== undefined) {
    headers["Content-Type"] = "application/json"
    body = JSON.stringify(call.body)
  }

  const res = await fetch(url, {
    method: call.method,
    headers,
    body,
    cache: "no-store",
  })
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`
    try {
      const errBody = (await res.json()) as { error?: string; error_description?: string }
      detail = errBody.error_description || errBody.error || detail
    } catch {
      /* ignore */
    }
    throw new Error(`Orders API call failed: ${detail}`)
  }
  return (await res.json()) as T
}

export async function callOrdersApi<T>(
  userMcpToken: string,
  call: OrdersApiCall,
): Promise<T> {
  const { accessToken } = await exchangeUserTokenForOrders(userMcpToken)
  const keyPair = await getMcpDpopKeyPair()
  const url = `${APP_BASE_URL}${call.path}`
  const dpop = await signDpopProof({
    keyPair,
    htm: call.method,
    htu: url,
    accessToken,
  })
  return sendOrdersApiRequest<T>(call, {
    Authorization: `DPoP ${accessToken}`,
    DPoP: dpop,
    Accept: "application/json",
  })
}

// For tokens already scoped to ORDERS_AUDIENCE that were never DPoP-bound —
// specifically a CIBA async-authorization token from
// getAsyncAuthorizationCredentials(). No MCP→Orders exchange needed (this
// isn't an MCP-audience token to begin with) and no DPoP proof (the CIBA flow
// never presents one, so the token carries no cnf.jkt) — see the
// optional-DPoP note in lib/api/auth-orders.ts.
export async function callOrdersApiWithBearerToken<T>(
  accessToken: string,
  call: OrdersApiCall,
): Promise<T> {
  return sendOrdersApiRequest<T>(call, {
    Authorization: `Bearer ${accessToken}`,
    Accept: "application/json",
  })
}

export async function createOrderWithBearerToken(
  accessToken: string,
  input: CreateOrderInput,
): Promise<OrdersApiOrder> {
  const json = await callOrdersApiWithBearerToken<{ data: OrdersApiOrder }>(accessToken, {
    method: "POST",
    path: "/api/orders",
    body: input,
  })
  return json.data
}
