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
 *    overwritten). This is the only one of the three that's a running log;
 *    it only needs session_id/user_id + device + timestamp, so there's no
 *    write-once metadata constraint to work around.
 *
 * 2 & 3. Reads whatever metadata the guest's session was CREATED with
 *    (anonymous session metadata is write-once at creation —
 *    lib/anon-session-client.ts never updates it on a renewal) out of
 *    event.anonymous_session.metadata and stamps it onto the user for
 *    personalization:
 *      - cart: pre-checkout cart, synced from lib/cart-context.tsx.
 *      - interest_type/interest_value/interest_label: first-touch browsing
 *        interest, always category-level (the shop page's category filter,
 *        OR a product page's own product.category — never a specific
 *        product_id, which is far less reusable as a signal and already
 *        captured anyway if the guest adds that product to cart), synced
 *        from lib/anon-session-client.ts's recordBrowsingInterest(), fired
 *        by components/store/record-browsing-interest.tsx on the
 *        shop/product pages. Because metadata is write-once, this is
 *        whichever of "browsed a category" or "added to cart" happened
 *        FIRST in that guest session — never both, and never a running log
 *        of every page the guest visited (unlike linked_sessions above).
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

  // 2. Anonymous session metadata values are strings only — the app
  // JSON-encodes the cart before sending it, so it must be parsed back out
  // here.
  const rawCart = metadata.cart
  if (typeof rawCart === "string") {
    try {
      const cart = JSON.parse(rawCart)
      if (Array.isArray(cart) && cart.length > 0) {
        api.user.setAppMetadata("last_anonymous_cart", cart)
      }
    } catch {
      // Untrusted input — ignore malformed metadata rather than failing login.
    }
  }

  // 3. First-touch browsing interest — always category-level, see above.
  const interestType = metadata.interest_type
  const interestValue = metadata.interest_value
  if (interestType === "category" && typeof interestValue === "string" && interestValue) {
    api.user.setAppMetadata("browsing_interest", {
      type: interestType,
      value: interestValue,
      label: typeof metadata.interest_label === "string" ? metadata.interest_label : interestValue,
    })
  }

  api.idToken.setCustomClaim(
    "https://maison.example.com/anonymous_session_id",
    anonymousSession.session_id,
  )
}
