/**
 * Reference only — not deployed by this app. Paste into a Post-Login Action
 * in the Auth0 Dashboard (Actions > Flows > Login) and add it to the flow.
 *
 * Requires the Anonymous Sessions beta enabled on this tenant. Reads the
 * guest's pre-checkout cart (synced from lib/cart-context.tsx via
 * app/api/anon-session/route.ts) out of event.anonymous_session.metadata and
 * stamps it onto the user for personalization. Anonymous session metadata is
 * untrusted/unverified input — never treat it as authoritative, and never
 * store anything sensitive there.
 *
 * @param {Event} event
 * @param {PostLoginAPI} api
 */
exports.onExecutePostLogin = async (event, api) => {
  const anonymousSession = event.anonymous_session
  if (!anonymousSession) return

  // Anonymous session metadata values are strings only — the app JSON-encodes
  // the cart before sending it, so it must be parsed back out here.
  const rawCart = anonymousSession.metadata && anonymousSession.metadata.cart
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

  api.idToken.setCustomClaim(
    "https://maison.example.com/anonymous_session_id",
    anonymousSession.session_id,
  )
}
