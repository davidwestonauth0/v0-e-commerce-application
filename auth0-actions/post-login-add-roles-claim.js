/**
 * Reference only — not deployed by this app. Paste into a Post-Login Action
 * in the Auth0 Dashboard (Actions > Flows > Login) and add it to the flow,
 * positioned after any Action that assigns roles conditionally.
 *
 * Puts the user's RBAC roles onto the ID token (and access token) as a
 * namespaced custom claim, so the app can decide whether to *show* the
 * "Impersonate" admin UI without an extra Management API call on every page
 * load. This is a UX gate only — the actual security boundary for
 * impersonation lives in the Custom Token Exchange Action
 * (custom-token-exchange-impersonation.js), which independently re-verifies
 * the role via the Management API at the moment of use. A forged or stale
 * claim here can make the button visible to someone who shouldn't see it,
 * but cannot by itself grant impersonation.
 *
 * Replace ROLES_CLAIM_NAMESPACE below with your actual app origin before
 * deploying — Auth0 requires custom claim names to be namespaced URIs.
 *
 * @param {Event} event
 * @param {PostLoginAPI} api
 */
const ROLES_CLAIM_NAMESPACE = "https://maison.example.com/roles"

exports.onExecutePostLogin = async (event, api) => {
  console.log("[roles-claim-action] event.authorization:", {
    userId: event.user && event.user.user_id,
    email: event.user && event.user.email,
    authorization: event.authorization,
  })
  if (!event.authorization || !event.authorization.roles) {
    console.log(
      "[roles-claim-action] no roles on event.authorization — skipping claim " +
        "(check the user has a role assigned in the dashboard, and that RBAC is enabled on this API/client)",
    )
    return
  }
  console.log("[roles-claim-action] setting claim:", {
    namespace: ROLES_CLAIM_NAMESPACE,
    roles: event.authorization.roles,
  })
  api.idToken.setCustomClaim(ROLES_CLAIM_NAMESPACE, event.authorization.roles)
  api.accessToken.setCustomClaim(ROLES_CLAIM_NAMESPACE, event.authorization.roles)
}
