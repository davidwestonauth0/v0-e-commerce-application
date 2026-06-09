import "server-only"
import { Auth0AI, getAccessTokenFromTokenVault } from "@auth0/ai-vercel"
import type { AuthorizationDetails } from "@auth0/ai"

import { auth0 } from "@/lib/auth0"

async function getRefreshToken(): Promise<string | undefined> {
  if (!auth0) return undefined
  const session = await auth0.getSession()
  return session?.tokenSet?.refreshToken
}

const auth0AI = new Auth0AI()

export const withCalendar = auth0AI.withTokenVault({
  connection: "google-oauth2",
  scopes: ["openid", "https://www.googleapis.com/auth/calendar.events"],
  refreshToken: getRefreshToken,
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
    scopes: ["openid"],
    requestedExpiry: 3600,
  })
}
