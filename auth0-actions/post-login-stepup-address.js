/**
 * Reference only — not deployed by this app. Paste into a Post-Login Action
 * in the Auth0 Dashboard (Actions > Flows > Login) and add it to the flow.
 * Replace REPLACE_WITH_{yourClientId} with this app's actual client_id.
 *
 * Forces an MFA challenge whenever the `update:address` scope is requested,
 * so a token containing that scope is only ever issued after step-up — the
 * app then simply checks for the scope's presence in the token as proof.
 * Adapted from Auth0's own step-up-for-APIs example:
 * https://auth0.com/docs/secure/multi-factor-authentication/step-up-authentication/configure-step-up-authentication-for-apis
 *
 * @param {Event} event
 * @param {PostLoginAPI} api
 */
exports.onExecutePostLogin = async (event, api) => {
  const CLIENTS_WITH_STEPUP = ["REPLACE_WITH_{yourClientId}"]

  if (CLIENTS_WITH_STEPUP.includes(event.client.client_id)) {
    if (event.transaction.requested_scopes.indexOf("update:address") > -1) {
      api.multifactor.enable("any", { allowRememberBrowser: false })
    }
  }
}
