import "server-only"
import { decodeJwt } from "jose"
import { UCP_AUTH0_DOMAIN, UCP_SERVER_URL } from "@/lib/ucp/config"
import { getMcpDpopKeyPair, signDpopProof } from "@/lib/dpop"
import { logAgentClaims } from "@/lib/agent/debug-claims"
import { recordTokenExchange } from "@/lib/debug-token-log"
import type { CreateOrderInput, OrdersApiOrder } from "@/lib/mcp/orders-client"

const ORDERS_AUDIENCE = process.env.ORDERS_AUDIENCE || ""

interface ExchangedToken {
  accessToken: string
  expiresAt: number
}

const tokenCache = new Map<string, ExchangedToken>()

function cacheKey(userUcpToken: string): string {
  try {
    const claims = decodeJwt(userUcpToken)
    return `${claims.sub ?? ""}:${claims.jti ?? userUcpToken.slice(-32)}`
  } catch {
    return userUcpToken
  }
}

async function exchangeUcpTokenForOrders(userUcpToken: string): Promise<ExchangedToken> {
  if (!UCP_AUTH0_DOMAIN) {
    throw new Error("AUTH0_DOMAIN is not configured")
  }
  if (!ORDERS_AUDIENCE) {
    throw new Error("ORDERS_AUDIENCE is not configured")
  }

  const clientId = process.env.UCP_CLIENT_ID
  const clientSecret = process.env.UCP_CLIENT_SECRET
  if (!clientId || !clientSecret) {
    throw new Error(
      "UCP_CLIENT_ID and UCP_CLIENT_SECRET are required for the UCP → Orders token exchange",
    )
  }

  const cached = tokenCache.get(cacheKey(userUcpToken))
  if (cached && cached.expiresAt - 30_000 > Date.now()) {
    logAgentClaims("UCP→Orders reuse (cached)", cached.accessToken)
    return cached
  }

  const keyPair = await getMcpDpopKeyPair()
  const tokenUrl = `https://${UCP_AUTH0_DOMAIN}/oauth/token`
  const dpop = await signDpopProof({ keyPair, htm: "POST", htu: tokenUrl })

  const params = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:token-exchange",
    subject_token: userUcpToken,
    subject_token_type: "urn:ietf:params:oauth:token-type:access_token",
    requested_token_type: "urn:ietf:params:oauth:token-type:access_token",
    audience: ORDERS_AUDIENCE,
    scope: "orders:read orders:write",
    client_id: clientId,
    client_secret: clientSecret,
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
    const raw = await res.text()
    throw new Error(`UCP→Orders token exchange failed (${res.status}): ${raw}`)
  }

  const body = (await res.json()) as {
    access_token: string
    expires_in: number
    scope?: string
  }

  const exchanged: ExchangedToken = {
    accessToken: body.access_token,
    expiresAt: Date.now() + body.expires_in * 1000,
  }

  logAgentClaims("UCP→Orders mint", exchanged.accessToken)
  try {
    recordTokenExchange({
      label: "UCP → Orders (OBO)",
      audience: ORDERS_AUDIENCE,
      scope: body.scope,
      subjectSub: decodeJwt(userUcpToken).sub as string | undefined,
      accessToken: exchanged.accessToken,
    })
  } catch {
    /* best-effort debug log only */
  }

  tokenCache.set(cacheKey(userUcpToken), exchanged)
  return exchanged
}

async function callOrdersApiFromUcp<T>(
  userUcpToken: string,
  call: { method: "GET" | "POST"; path: string; body?: unknown },
): Promise<T> {
  const { accessToken } = await exchangeUcpTokenForOrders(userUcpToken)
  const keyPair = await getMcpDpopKeyPair()
  const url = `${UCP_SERVER_URL}${call.path}`
  const dpop = await signDpopProof({
    keyPair,
    htm: call.method,
    htu: url,
    accessToken,
  })

  const headers: Record<string, string> = {
    Authorization: `DPoP ${accessToken}`,
    DPoP: dpop,
    Accept: "application/json",
  }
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
    const text = await res.text()
    throw new Error(`Orders API call failed (${res.status}): ${text}`)
  }

  return (await res.json()) as T
}

export async function ucpListOrders(userUcpToken: string): Promise<OrdersApiOrder[]> {
  const json = await callOrdersApiFromUcp<{ data: OrdersApiOrder[] }>(userUcpToken, {
    method: "GET",
    path: "/api/orders",
  })
  return json.data ?? []
}

export async function ucpCreateOrder(
  userUcpToken: string,
  input: CreateOrderInput,
): Promise<OrdersApiOrder> {
  const json = await callOrdersApiFromUcp<{ data: OrdersApiOrder }>(userUcpToken, {
    method: "POST",
    path: "/api/orders",
    body: input,
  })
  return json.data
}
