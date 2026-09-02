import "server-only"
import { Auth0AI, getAccessTokenFromTokenVault } from "@auth0/ai-vercel"
import type { AuthorizationDetails } from "@auth0/ai"
import { AccessDeniedInterrupt, AsyncAuthorizationInterrupt } from "@auth0/ai/interrupts"
import { getAgentRequestContext } from "@/lib/agent/request-context"

import { auth0, getDomain, ORDERS_AUDIENCE } from "@/lib/auth0"
import { AccessTokenForConnectionError } from "@auth0/nextjs-auth0/errors"
import type { TokenResponse } from "@auth0/ai"

// auth0.getAccessTokenForConnection uses the same client that issued the
// session refresh token, and handles DPoP internally — avoiding both the
// mixed-client rejection and the need to send DPoP proofs manually.
async function getGoogleConnectionToken(): Promise<TokenResponse | undefined> {
  if (!auth0) return undefined
  try {
    const result = await auth0.getAccessTokenForConnection({ connection: "google-oauth2" })
    console.log("[auth0-ai] getAccessTokenForConnection succeeded", {
      tokenLength: result.token?.length,
      expiresAt: result.expiresAt,
    })
    const expiresIn = result.expiresAt
      ? Math.max(0, result.expiresAt - Math.floor(Date.now() / 1000))
      : 3600
    return {
      access_token: result.token,
      // getAccessTokenForConnection doesn't return scopes; use the known set
      scope: "openid https://www.googleapis.com/auth/calendar.events",
      expires_in: expiresIn,
      id_token: "",
    } satisfies TokenResponse
  } catch (err) {
    if (err instanceof AccessTokenForConnectionError) {
      // No linked account, missing refresh token, or exchange failed.
      // Return undefined so the SDK throws TokenVaultInterrupt → connect UI.
      console.log("[auth0-ai] getAccessTokenForConnection: AccessTokenForConnectionError", {
        code: err.code,
        message: err.message,
        cause: err.cause,
      })
      return undefined
    }
    console.log("[auth0-ai] getAccessTokenForConnection: unexpected error", err)
    throw err
  }
}

const auth0AI = new Auth0AI()

// CIBA (createOrderHighValueAuthorizer, below) is authorized separately, as
// "Maison Agent" rather than the shopper's own "Maison" web client — see the
// comment above createOrderHighValueAuthorizer for why that distinction
// matters. Calendar/Token Vault linking below keeps using the shopper's own
// client (auth0AI's implicit AUTH0_CLIENT_ID default), matching
// getGoogleConnectionToken's use of the shopper's own `auth0` session client.
function getAgentClientCredentials(): { clientId: string; clientSecret: string } {
  const clientId = process.env.AUTH0_AGENT_CLIENT_ID ?? ""
  const clientSecret = process.env.AUTH0_AGENT_CLIENT_SECRET ?? ""
  if (!clientId || !clientSecret) {
    throw new Error(
      "AUTH0_AGENT_CLIENT_ID and AUTH0_AGENT_CLIENT_SECRET must be set — CIBA purchase " +
        "approval authorizes as \"Maison Agent\", not the shopper's own web client.",
    )
  }
  return { clientId, clientSecret }
}

const agentAuth0AI = new Auth0AI({
  auth0: { domain: getDomain(), ...getAgentClientCredentials() },
})

export const withCalendar = auth0AI.withTokenVault({
  connection: "google-oauth2",
  // offline_access is an OIDC/Auth0 scope, not a real Google one — Connected
  // Accounts forwards this scope list straight to Google's consent screen,
  // which rejects it outright ("invalid_scope"), looping the connect prompt
  // forever. Token Vault requests a refresh token from the upstream
  // connection on its own; it doesn't need offline_access spelled out here.
  scopes: ["openid", "https://www.googleapis.com/auth/calendar.events"],
  accessToken: getGoogleConnectionToken,
})

export const getGoogleAccessToken = async () => getAccessTokenFromTokenVault()

/**
 * Gates a Vercel AI tool behind CIBA async authorization. Auth0 emails the
 * user with an approve/deny link; the agent is interrupted until the user
 * responds.
 *
 * `requestedExpiry > 300` routes the notification through the email channel
 * instead of Guardian mobile push.
 *
 * The tool must include `estimated_total` and `items` fields in its input
 * schema so the wrapper can build a binding message and RAR authorization
 * details for the approval email.
 *
 * The `authorization_details` type "purchase_order" must be registered as an
 * allowed RAR type on the Auth0 tenant (Dashboard → APIs → your API →
 * Authorization Details Types).
 *
 * Built ONCE at module load, not per-request/per-user — this used to be a
 * factory function called fresh on every request (createPurchaseApprovalWrapper(userSub)),
 * which was the actual cause of every CIBA poll minting a brand new request
 * (and a brand new approval email) instead of checking the one already in
 * flight. `withAsyncAuthorization()` constructs a fresh AsyncAuthorizer — and
 * therefore a fresh AuthenticationClient — on every
 * call, and @auth0/ai's AsyncAuthorizerBase.getInstanceID() derives the
 * pending-request lookup key from `stableHash({ auth0: this.auth0, ... })`.
 * stable-hash's own algorithm (node_modules/stable-hash/dist/index.js) only
 * does real structural hashing for plain Object/Array — any class instance
 * (including AuthenticationClient) falls through to an auto-incrementing
 * counter cached by object *reference*, not by value. A fresh
 * AuthenticationClient every request means a fresh, never-matching counter
 * every request, so the "is there already a pending request for this poll"
 * lookup always missed.
 *
 * userID can no longer be a closure argument now that this is built once —
 * it reads the current request's user from lib/agent/request-context.ts
 * instead (app/api/agent/route.ts wraps the request in
 * runWithAgentRequestContext before this can be invoked).
 */

interface PurchaseToolInput {
  estimated_total?: number
  items?: Array<{ product_id: string; quantity: number; size?: string; color?: string }>
  shipping_address?: { first_name?: string; last_name?: string }
}

export const createOrderHighValueAuthorizer = agentAuth0AI.withAsyncAuthorization({
    userID: () => {
      const userSub = getAgentRequestContext()?.userSub
      if (!userSub) {
        throw new Error(
          "No userSub in agent request context — runWithAgentRequestContext must wrap this call",
        )
      }
      return userSub
    },
    bindingMessage: (toolInput: PurchaseToolInput) => {
      const total = Number(toolInput?.estimated_total ?? 0)
      return `Approve: GBP ${total.toFixed(2)}`
    },
    authorizationDetails: (toolInput: PurchaseToolInput): AuthorizationDetails[] => {
      const total = Number(toolInput?.estimated_total ?? 0)
      const itemCount = toolInput?.items?.reduce((n, i) => n + i.quantity, 0) ?? 0
      const recipient = [
        toolInput?.shipping_address?.first_name,
        toolInput?.shipping_address?.last_name,
      ]
        .filter(Boolean)
        .join(" ") || undefined

      return [
        {
          type: "purchase_order",
          amount: { value: total, currency: "GBP" },
          items_count: itemCount,
          merchant: "MAISON Fashion Store",
          ...(recipient ? { recipient } : {}),
        },
      ]
    },
    audience: ORDERS_AUDIENCE || undefined,
    // orders:read/write so the CIBA-issued token itself can call the Orders
    // API directly (via getAsyncAuthorizationCredentials()) once approved,
    // instead of discarding it and reusing an unrelated MCP-bridge token.
    scopes: ["openid", "orders:read", "orders:write"],
    requestedExpiry: 3600,
    // Interrupt mode (the default — no onAuthorizationRequest override):
    // throws AuthorizationPendingInterrupt back to the client instead of
    // blocking the tool call while polling silently, so AgentChat.tsx can
    // show a real "next check in Xs" countdown (from the interrupt's own
    // nextRetryInterval()) and auto-resume. This was tried before and
    // abandoned over a real bug in @auth0/ai-vercel's invokeTools() (it drops
    // toolCallId/toolName/input from repeat-interrupt errors, breaking
    // addToolResult-based resume from the 2nd poll onward) — fixed on our
    // side in app/api/agent/route.ts's resumeInterruptedTool(), which
    // reattaches those fields itself before they'd otherwise reach
    // errorSerializer empty. No SDK upgrade fixes this; confirmed still
    // present in @auth0/ai-vercel's latest release (5.1.1) and on main.
    //
    // Needs the pending auth request to survive between the initial call and
    // each resume() — separate HTTP requests — which the default in-memory
    // store handles fine for this single-process setup; a multi-instance
    // production deployment would need a durable store instead.
    //
    // Without this, any non-pending failure (access denied, request expired,
    // CIBA request itself failing, ...) is just *returned* as the tool's
    // result rather than thrown — nothing gets logged, and the model, staring
    // at a raw Error object as if it were a normal result, fabricates a
    // plausible-sounding cover story instead of reporting what really happened.
    onUnauthorized: async (err: Error | AsyncAuthorizationInterrupt) => {
      if (err instanceof AccessDeniedInterrupt) {
        // Explicit user rejection — not an error, so log at info level and
        // give the model an honest "declined" result rather than "failed".
        console.log("[create_order_high_value] purchase approval denied by user:", err.message)
        return {
          success: false,
          denied: true,
          message: "The account holder declined to approve this purchase.",
        }
      }
      console.error("[create_order_high_value] authorization did not succeed:", err)
      return {
        success: false,
        error: err.message || "Purchase approval failed",
        message: `Could not complete the approval: ${err.message || "unknown error"}. Please try again or contact support.`,
      }
    },
})
