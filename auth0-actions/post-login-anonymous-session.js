/**
 * Reference only — not deployed by this app. Paste into a Post-Login Action
 * in the Auth0 Dashboard (Actions > Flows > Login) and add it to the flow.
 *
 * Requires the Anonymous Sessions beta enabled on this tenant. Three
 * independent things happen here, all gated on event.anonymous_session
 * existing at all:
 *
 * 1. linked_sessions audit trail — every anonymous session that ever got
 *    linked to this user, appended to app_metadata.linked_sessions (never
 *    overwritten). Built here from event data, not from session metadata,
 *    so it only needs session_id/user_id + device + timestamp.
 *
 * 2 & 3. Reads the guest session's latest metadata (anonymous session
 *    metadata can now be updated on a renewal, not just at creation — see
 *    lib/anon-session-client.ts's syncMergedMetadata, re-confirmed live
 *    2026-11-03) out of event.anonymous_session.metadata and stamps it onto
 *    the user for personalization:
 *      - cart_id: a random identifier minted client-side the first time the
 *        guest adds an item (lib/cart-context.tsx) — deliberately NOT the
 *        cart's actual contents, so this Action (and app_metadata) never
 *        sees what's in the cart. There is no server-side cart store keyed
 *        by this id yet; it's a correlation token only, for whenever one
 *        exists.
 *      - interests: every DISTINCT category the guest browsed this session
 *        (the shop page's category filter, OR a product page's own
 *        product.category — never a specific product_id, which is far
 *        less reusable as a signal and already captured anyway if the
 *        guest adds that product to cart), JSON-encoded as a single string
 *        by lib/anon-session-client.ts's recordBrowsingInterest(), fired by
 *        components/store/record-browsing-interest.tsx on the
 *        shop/product pages every time the CATEGORY changes. Capped at 10
 *        entries client-side (oldest dropped), so this grows across the
 *        session but isn't unbounded.
 *
 * Anonymous session metadata is untrusted/unverified input — never treat it
 * as authoritative, and never store anything sensitive there.
 *
 * @param {Event} event
 * @param {PostLoginAPI} api
 */
exports.onExecutePostLogin = async (event, api) => {
  const anonymousSession = event.anonymous_session
  if (!anonymousSession) return

  // 1. Audit trail of every anonymous session linked to this user — kept
  // as-is from the deployed version, just folded into this same Action
  // rather than a separate one.
  const linkedSessions = event.user.app_metadata?.linked_sessions || []
  api.user.setAppMetadata("linked_sessions", [
    ...linkedSessions,
    {
      user_id: anonymousSession.user_id,
      linked_at: new Date().toISOString(),
      device: event.request.user_agent,
    },
  ])

  const metadata = anonymousSession.metadata || {}

  // 2. Opaque cart correlation id — NOT cart contents, see above.
  const cartId = metadata.cart_id
  if (typeof cartId === "string" && cartId) {
    api.user.setAppMetadata("last_anonymous_cart_id", cartId)
  }

  // 3. Browsing interests — always category-level, see above. Every
  // distinct category the guest browsed, JSON-encoded as a single
  // "interests" string (metadata values must be strings) by
  // lib/anon-session-client.ts's recordBrowsingInterest().
  const rawInterests = metadata.interests
  if (typeof rawInterests === "string") {
    try {
      const interests = JSON.parse(rawInterests)
      if (Array.isArray(interests) && interests.length > 0) {
        api.user.setAppMetadata("browsing_interests", interests)
      }
    } catch {
      // Untrusted input — ignore malformed metadata rather than failing login.
    }
  }

  api.idToken.setCustomClaim(
    "https://maison.example.com/anonymous_session_id",
    anonymousSession.session_id,
  )
}
