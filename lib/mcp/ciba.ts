import "server-only"
import { AUTH0_DOMAIN } from "./config"

const ORDERS_AUDIENCE = process.env.ORDERS_AUDIENCE || process.env.AUTH0_AUDIENCE || ""

function getClientCredentials(): { clientId: string; clientSecret: string } {
  const clientId =
    process.env.CIBA_CLIENT_ID ??
    process.env.MCP_CLIENT_ID ??
    process.env.AUTH0_CLIENT_ID ??
    ""
  const clientSecret =
    process.env.CIBA_CLIENT_SECRET ??
    process.env.MCP_CLIENT_SECRET ??
    process.env.AUTH0_CLIENT_SECRET ??
    ""
  if (!clientId || !clientSecret) {
    throw new Error(
      "CIBA client credentials not configured. Set CIBA_CLIENT_ID and CIBA_CLIENT_SECRET " +
        "(or MCP_CLIENT_ID / MCP_CLIENT_SECRET as a fallback).",
    )
  }
  return { clientId, clientSecret }
}

export interface CibaStartResult {
  auth_req_id: string
  expires_in: number
  interval: number
}

/**
 * POST /bc-authorize — initiates a CIBA request and returns auth_req_id.
 *
 * Setting requested_expiry > 300 routes the notification through Auth0's
 * email channel instead of Guardian mobile push.
 */
export async function startCibaRequest(options: {
  userSub: string
  total: number
  itemCount: number
}): Promise<CibaStartResult> {
  const domain = AUTH0_DOMAIN
  if (!domain) throw new Error("AUTH0_DOMAIN is not configured")
  const { clientId, clientSecret } = getClientCredentials()

  const iss = `https://${domain}/`
  const loginHint = JSON.stringify({ format: "iss_sub", iss, sub: options.userSub })

  // Max 64 chars; restricted to alphanumeric + +-_.,:#  (no parentheses)
  const bindingMessage =
    `Approve: GBP ${options.total.toFixed(2)}, ${options.itemCount} items`.slice(0, 64)

  const authorizationDetails = JSON.stringify([
    {
      type: "purchase_order",
      amount: { value: options.total, currency: "GBP" },
      items_count: options.itemCount,
      merchant: "MAISON Fashion Store",
    },
  ])

  const params = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    login_hint: loginHint,
    scope: "openid",
    binding_message: bindingMessage,
    authorization_details: authorizationDetails,
    audience: ORDERS_AUDIENCE,
    requested_expiry: "3600", // > 300 → email channel
  })

  const res = await fetch(`https://${domain}/bc-authorize`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  })

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as {
      error?: string
      error_description?: string
    }
    throw new Error(
      err.error_description ??
        err.error ??
        `CIBA initiation failed (${res.status})`,
    )
  }

  return res.json() as Promise<CibaStartResult>
}

export interface CibaApprovalResult {
  approved: boolean
  reason?: string
}

export type CibaCredentials = { clientId: string; clientSecret: string }

export function getImpersonationClientCredentials(): CibaCredentials {
  // Impersonation CIBA must use the main RWA client (AUTH0_CLIENT_ID), not the
  // MCP M2M client — the MCP client is not CIBA-enabled on the tenant.
  // CIBA_CLIENT_ID is still honoured if explicitly set (e.g. a dedicated
  // back-channel client), but we skip the MCP_CLIENT_ID fallback entirely.
  const clientId = process.env.CIBA_CLIENT_ID ?? process.env.AUTH0_CLIENT_ID ?? ""
  const clientSecret = process.env.CIBA_CLIENT_SECRET ?? process.env.AUTH0_CLIENT_SECRET ?? ""
  if (!clientId || !clientSecret) {
    throw new Error(
      "Impersonation CIBA credentials not configured. Set AUTH0_CLIENT_ID and AUTH0_CLIENT_SECRET.",
    )
  }
  return { clientId, clientSecret }
}

export async function startImpersonationCibaRequest(options: {
  targetUserSub: string
  adminEmail: string
}): Promise<CibaStartResult> {
  const domain = AUTH0_DOMAIN
  if (!domain) throw new Error("AUTH0_DOMAIN is not configured")
  const { clientId, clientSecret } = getImpersonationClientCredentials()

  const iss = `https://${domain}/`
  const loginHint = JSON.stringify({ format: "iss_sub", iss, sub: options.targetUserSub })

  // @ is not in Auth0's allowed binding_message charset (alphanumeric + +-_.,:#)
  const safeAdmin = options.adminEmail.replace("@", ".").slice(0, 30)
  const bindingMessage = `Maison: support access by ${safeAdmin}`.slice(0, 64)

  const params = new URLSearchParams({
    client_id: clientId,
    client_secret: clientSecret,
    login_hint: loginHint,
    scope: "openid",
    binding_message: bindingMessage,
    // requested_expiry omitted (defaults to ≤300) → Guardian push channel
  })

  const res = await fetch(`https://${domain}/bc-authorize`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  })

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as {
      error?: string
      error_description?: string
    }
    throw new Error(
      err.error_description ?? err.error ?? `CIBA initiation failed (${res.status})`,
    )
  }

  return res.json() as Promise<CibaStartResult>
}

/**
 * Polls until the CIBA request is approved, denied, or the max wait elapses.
 * Returns { approved: true } on success, { approved: false, reason } otherwise.
 */
export async function waitForCibaApproval(
  authReqId: string,
  intervalSeconds: number,
  maxWaitSeconds: number,
  credentials?: CibaCredentials,
): Promise<CibaApprovalResult> {
  const deadline = Date.now() + maxWaitSeconds * 1000
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, intervalSeconds * 1000))
    const result = await pollCibaRequest(authReqId, credentials)
    if (result.status === "approved") return { approved: true }
    if (result.status === "denied") return { approved: false, reason: result.reason }
  }
  return { approved: false, reason: "timed out waiting for user approval" }
}

export type CibaPollStatus =
  | { status: "pending" }
  | { status: "approved" }
  | { status: "denied"; reason: string }

/**
 * POST /oauth/token with the CIBA grant — polls once.
 * Returns pending / approved / denied without throwing for expected states.
 */
export async function pollCibaRequest(
  authReqId: string,
  credentials?: CibaCredentials,
): Promise<CibaPollStatus> {
  const domain = AUTH0_DOMAIN
  if (!domain) throw new Error("AUTH0_DOMAIN is not configured")
  const { clientId, clientSecret } = credentials ?? getClientCredentials()

  const params = new URLSearchParams({
    grant_type: "urn:openid:params:grant-type:ciba",
    client_id: clientId,
    client_secret: clientSecret,
    auth_req_id: authReqId,
  })

  const res = await fetch(`https://${domain}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  })

  if (res.ok) {
    return { status: "approved" }
  }

  const err = (await res.json().catch(() => ({ error: "unknown" }))) as {
    error?: string
    error_description?: string
  }

  if (err.error === "authorization_pending" || err.error === "slow_down") {
    return { status: "pending" }
  }

  if (err.error === "access_denied" || err.error === "expired_token") {
    return { status: "denied", reason: err.error_description ?? err.error ?? "denied" }
  }

  throw new Error(err.error_description ?? err.error ?? `CIBA poll failed (${res.status})`)
}
