/**
 * Reference only — not deployed by this app. Paste into a Post-Login Action
 * in the Auth0 Dashboard (Actions > Flows > Login) and add it to the flow.
 * Replace REPLACE_WITH_{yourClientId} with this app's actual client_id.
 *
 * Forces an MFA challenge when the order total for the in-progress checkout
 * exceeds the threshold. There's no "current basket total" available inside
 * a Post-Login Action — the amount has to be threaded through as a custom
 * query parameter on the /authorize request (same mechanism this app already
 * uses for correlation_id/ui_locales/prompt_profile), e.g. building the
 * step-up redirect as:
 *
 *   /auth/login?scope=<...>&amount=275.50&returnTo=/checkout
 *
 * Auth0 Actions can read arbitrary custom query params off event.request.query
 * — no Dashboard configuration needed for that part. Same "check the token"
 * verification pattern as auth0-actions/post-login-stepup-address.js applies
 * here too: once MFA has been completed, the token Auth0 issues is the proof
 * — there's no separate claim to check.
 *
 * @param {Event} event
 * @param {PostLoginAPI} api
 */
exports.onExecutePostLogin = async (event, api) => {
  const CLIENTS_WITH_STEPUP = ["REPLACE_WITH_{yourClientId}"]
  const AMOUNT_THRESHOLD_GBP = 250

  if (!CLIENTS_WITH_STEPUP.includes(event.client.client_id)) {
    return
  }

  const rawAmount = event.request.query && event.request.query.amount
  if (!rawAmount) {
    return
  }

  const amount = Number.parseFloat(rawAmount)
  if (!Number.isFinite(amount)) {
    return
  }

  if (amount > AMOUNT_THRESHOLD_GBP) {
    api.multifactor.enable("any", { allowRememberBrowser: false })
  }
}
