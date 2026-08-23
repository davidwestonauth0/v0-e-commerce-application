import "server-only"
import { Auth0AI, getAccessTokenFromTokenVault } from "@auth0/ai-vercel"
import type { AuthorizationDetails } from "@auth0/ai"

import { auth0, ORDERS_AUDIENCE } from "@/lib/auth0"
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
 * Returns a ToolWrapper that gates a Vercel AI tool behind CIBA async
 * authorization. Auth0 emails the user with an approve/deny link; the agent
 * is interrupted until the user responds.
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
 */

interface PurchaseToolInput {
  estimated_total?: number
  items?: Array<{ product_id: string; quantity: number; size?: string; color?: string }>
  shipping_address?: { first_name?: string; last_name?: string }
}

export function createPurchaseApprovalWrapper(userSub: string) {
  return auth0AI.withAsyncAuthorization({
    userID: userSub,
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
    scopes: ["openid"],
    requestedExpiry: 3600,
    // Interrupt mode (the default — no onAuthorizationRequest override):
    // throws AuthorizationPendingInterrupt back to the client instead of
    // blocking the tool call while polling silently. Lets AgentChat.tsx show
    // a real "next check in Xs" countdown (from the interrupt's own
    // nextRetryInterval()) and auto-resume, instead of a single opaque wait.
    // Needs the pending auth request to survive between the initial call and
    // each resume() — separate HTTP requests — which the default in-memory
    // store handles fine for this single-process setup; a multi-instance
    // production deployment would need a durable store instead.
  })
}
