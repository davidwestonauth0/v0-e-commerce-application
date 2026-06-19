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
      return undefined
    }
    throw err
  }
}

const auth0AI = new Auth0AI()

export const withCalendar = auth0AI.withTokenVault({
  connection: "google-oauth2",
  // offline_access tells Auth0 to request access_type=offline from Google so
  // a refresh token is issued and stored in Token Vault.
  scopes: ["openid", "offline_access", "https://www.googleapis.com/auth/calendar.events"],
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
    // Polling mode: SDK polls in the background until the user approves the
    // email, then calls execute automatically. No interrupt is thrown and no
    // persistent store is needed between requests.
    onAuthorizationRequest: async () => {},
  })
}
