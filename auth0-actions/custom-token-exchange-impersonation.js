/**
 * Reference only — not deployed by this app. This is a Custom Token Exchange
 * Action (a different flow type from Login Actions above — it has no "add
 * to a flow" step; instead you register a Token Exchange Profile that points
 * at this Action's ID, see the setup guide). Paste into Actions > Library >
 * Build Custom, choose trigger "Custom Token Exchange".
 *
 * Implements the "support agent logs in as another user" flow from
 * https://auth0.com/docs/authenticate/single-sign-on/session-delegation
 * (Early Access — confirm it's enabled on your tenant before relying on
 * this). Two tokens arrive on every request:
 *
 *   - subject_token: a short-lived JWT OUR OWN BACKEND signs, identifying
 *     the target user to impersonate (custom subject_token_type — Auth0 has
 *     no native way to name an arbitrary target user, so we supply this
 *     ourselves and verify it here with a shared secret).
 *   - actor_token: the admin's OWN, real Auth0-issued ID token from their
 *     already-logged-in browser session (actor_token_type =
 *     urn:ietf:params:oauth:token-type:id_token). Because this is a genuine
 *     same-tenant Auth0 ID token, Auth0 verifies it before this Action runs
 *     and populates event.transaction.actor_token_user for us — we don't
 *     need to independently verify who the admin claims to be, only that
 *     they currently hold the required role (checked via the Management
 *     API below, not trusted from the token alone).
 *
 * Requires these secrets configured on this Action (Actions > Library >
 * this Action > Secrets):
 *   - IMPERSONATION_SIGNING_SECRET: shared with the app backend; verifies
 *     the subject_token's signature.
 *   - MGMT_CLIENT_ID / MGMT_CLIENT_SECRET: an M2M application authorized for
 *     the Management API with at least read:users and read:roles scopes —
 *     used to independently re-check the admin's role at exchange time.
 *
 * Logging: every console.log/console.error here shows up under Monitoring >
 * Logs (filter by "Custom Token Exchange") and in the Actions editor's
 * Real-time tab while testing — it does NOT reach this app's own server
 * console, since this code runs on Auth0's side, not in Next.js.
 *
 * @param {Event} event
 * @param {CustomTokenExchangeAPI} api
 */
const REQUIRED_ROLE_NAME = "support_agent"
const SESSION_TRANSFER_AUDIENCE_SUFFIX = ":session_transfer"

exports.onExecuteCustomTokenExchange = async (event, api) => {
  // Full dump rather than a curated subset — this is exactly what caught the
  // requested_token_type mix-up (it's null, not the audience). Includes full
  // tokens and actor_token_user (PII) — support-tool-only surface, same
  // logging convention as the rest of this app's OAuth debug output.
  console.log("[impersonation-action] event.transaction:", event.transaction)
  console.log("[impersonation-action] event.resource_server:", event.resource_server)
  console.log("[impersonation-action] event.client:", event.client)

  // This Action is registered against one Token Exchange Profile, so in
  // practice it only ever sees our subject_token_type — this check is
  // defense in depth in case the profile config or audience is ever wrong.
  // NOTE: requested_token_type is the requested *token format*
  // (e.g. urn:ietf:params:oauth:token-type:access_token) — a different OAuth
  // param from audience, which is what actually carries "session_transfer".
  // Our app never sends requested_token_type at all, so gating on it here
  // was rejecting every request unconditionally regardless of audience.
  if (!audienceLooksLikeSessionTransfer(event)) {
    console.error("[impersonation-action] denying — unexpected audience:", {
      requested_token_type: event.transaction.requested_token_type,
      resource_server: event.resource_server && event.resource_server.identifier,
    })
    api.access.deny("unexpected_audience", "This exchange is only valid for session delegation.")
    return
  }

  // 1. Verify the subject_token (our own signed JWT naming the target user).
  let targetUserId
  try {
    targetUserId = await verifySubjectToken(event.transaction.subject_token, event.secrets.IMPERSONATION_SIGNING_SECRET)
    console.log("[impersonation-action] subject_token verified:", { targetUserId })
  } catch (err) {
    console.error("[impersonation-action] denying — invalid subject_token:", {
      error: err.message,
      subject_token: event.transaction.subject_token,
    })
    api.access.rejectInvalidSubjectToken(`Invalid impersonation token: ${err.message}`)
    return
  }

  // 2. The admin's identity comes from actor_token_user, populated by Auth0
  // itself because actor_token was a valid same-tenant ID token — NOT from
  // anything in our own subject_token. Verify this object's exact shape
  // against your tenant during setup; adjust the field name below if it
  // differs (Auth0's docs for this Early Access feature don't pin it down
  // precisely as of writing).
  const actorUser = event.transaction.actor_token_user
  console.log("[impersonation-action] actor_token_user:", actorUser)
  const adminUserId = actorUser && (actorUser.user_id || actorUser.sub)
  if (!adminUserId) {
    console.error("[impersonation-action] denying — no actor_token_user resolved:", {
      actor_token_type: event.transaction.actor_token_type,
      actor_token_present: Boolean(event.transaction.actor_token),
      actorUser,
    })
    api.access.deny("missing_actor", "No verified actor identity on this request.")
    return
  }

  // 3. Independently re-check the admin's role via the Management API —
  // this is the actual security boundary, not the app's UI gate and not
  // anything carried in either token. A role assignment can be revoked
  // between login and this exchange; only a check made right now is trustworthy.
  const mgmtDomain = event.secrets.MGMT_DOMAIN || event.request.hostname
  console.log("[impersonation-action] checking role:", {
    adminUserId,
    requiredRole: REQUIRED_ROLE_NAME,
    mgmtDomain,
    mgmtClientIdConfigured: Boolean(event.secrets.MGMT_CLIENT_ID),
    mgmtClientSecretConfigured: Boolean(event.secrets.MGMT_CLIENT_SECRET),
  })
  const hasRole = await adminHasRequiredRole(adminUserId, event.secrets.MGMT_CLIENT_ID, event.secrets.MGMT_CLIENT_SECRET, mgmtDomain)
  console.log("[impersonation-action] role check result:", { adminUserId, hasRole })
  if (!hasRole) {
    api.access.deny("impersonation_denied", "Actor does not hold the required role.")
    return
  }

  // 4. Authorize the exchange. setActor() is required for a Session
  // Transfer Token — omitting it returns a 400 per Auth0's docs. Auth0
  // carries this straight through as the `act` claim on the resulting ID
  // token (act.sub, plus whatever extra fields are passed here) — the app
  // reads act.email to show "acting as {admin}" without another Management
  // API call. email comes along on actor_token_user for free since it's
  // populated from the admin's own real ID token.
  console.log("[impersonation-action] authorizing exchange:", {
    targetUserId,
    adminUserId,
    adminEmail: actorUser.email,
  })
  api.authentication.setUserById(targetUserId)
  api.authentication.setActor({ sub: adminUserId, email: actorUser.email })
}

function audienceLooksLikeSessionTransfer(event) {
  // The requested audience for this flow is urn:{tenant-domain}:session_transfer.
  // event.resource_server.identifier carries whatever audience the caller
  // requested — confirm the suffix rather than hardcoding the full domain.
  // (requested_token_type_hint isn't a real field on event.transaction —
  // removed; this was never actually verified against the live event shape.)
  const audience = event.resource_server && event.resource_server.identifier
  return typeof audience === "string" && audience.endsWith(SESSION_TRANSFER_AUDIENCE_SUFFIX)
}

async function verifySubjectToken(subjectToken, signingSecret) {
  // Actions support a limited set of npm modules — 'jsonwebtoken' is
  // allowlisted. Add it under this Action's "Dependencies" tab if it's not
  // already available.
  const jwt = require("jsonwebtoken")
  const payload = jwt.verify(subjectToken, signingSecret, { algorithms: ["HS256"] })
  if (!payload.target_user_id) {
    throw new Error("subject_token missing target_user_id claim")
  }
  return payload.target_user_id
}

async function adminHasRequiredRole(userId, clientId, clientSecret, domain) {
  const tokenRes = await fetch(`https://${domain}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
      audience: `https://${domain}/api/v2/`,
    }),
  })
  const tokenBody = await tokenRes.text()
  if (!tokenRes.ok) {
    console.error("[impersonation-action] Management API token request failed:", {
      status: tokenRes.status,
      body: tokenBody,
    })
    return false
  }
  const { access_token } = JSON.parse(tokenBody)

  const rolesRes = await fetch(`https://${domain}/api/v2/users/${encodeURIComponent(userId)}/roles`, {
    headers: { Authorization: `Bearer ${access_token}` },
  })
  const rolesBody = await rolesRes.text()
  if (!rolesRes.ok) {
    console.error("[impersonation-action] Management API roles lookup failed:", {
      userId,
      status: rolesRes.status,
      body: rolesBody,
    })
    return false
  }
  const roles = JSON.parse(rolesBody)
  console.log("[impersonation-action] roles fetched for admin:", {
    userId,
    roles: Array.isArray(roles) ? roles.map((r) => r.name) : roles,
  })
  return Array.isArray(roles) && roles.some((r) => r.name === REQUIRED_ROLE_NAME)
}
