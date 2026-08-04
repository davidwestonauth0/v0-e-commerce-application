# MAISON

**Live:** [maison.westondemos.co.uk](https://maison.westondemos.co.uk/)

Premium fashion, sold direct — and, for a small circle of affiliated brands, the identity and credit rails underneath their checkouts too. One affilated brand is [Veridian](https://veridian.westondemos.co.uk/).

This is a [Next.js](https://nextjs.org) project bootstrapped with [v0](https://v0.app), built out into a demo of nearly the full breadth of what Auth0 can do for a modern consumer application.

## The Maison Group

Maison isn't just a storefront — in this demo universe it's the anchor identity provider for a small family of affiliated brands, all built on the same Auth0 tenant family:

- **[Veridian](https://veridian.westondemos.co.uk/)** — *"Crafted essentials for the everyday explorer."* A small workshop clothing brand, and Maison's most direct commerce partner. At [Veridian's checkout](https://veridian.westondemos.co.uk/checkout), a customer can choose **"Buy with Maison"** — Veridian never touches Maison's credit ledger or the customer's Maison credentials directly. Instead it *pushes* the exact transaction (merchant, amount, currency, line items) straight to Maison's authorization server via a **[Pushed Authorization Request](https://auth0.com/docs/get-started/authentication-and-authorization-flow/authorization-code-flow/authorization-code-flow-with-par) (RFC 9126)** carrying **[Rich Authorization Details](https://auth0.com/docs/get-started/authentication-and-authorization-flow/authorization-code-flow/authorization-code-flow-with-rar) (RFC 9396)**, **[DPoP](https://auth0.com/docs/secure/sender-constraining/demonstrating-proof-of-possession-dpop)-bound** (RFC 9449) end to end, then redirects the shopper to Maison to approve that specific purchase against their **Maison Credit** facility. Nothing about the transaction ever passes through the browser as a plain query string — it's pushed server-to-server before the redirect even happens. Purchases over £500 trigger [step-up MFA](https://auth0.com/docs/secure/multi-factor-authentication/step-up-authentication) on Maison's side before the credit facility will authorize them.

The throughline: Auth0 identity is the thing that lets a customer's trust in Maison extend outward — to a partner's checkout, to an AI agent acting on their behalf — without either of those surfaces having to become their own identity provider.

## Auth0 Features Demonstrated

Rather than a dry feature list, here's where each Auth0 capability actually shows up as a customer moves through the app — in order.

### 1. Browsing, before any identity exists
- **[Anonymous session tracking](https://auth0.com/docs/manage-users/sessions/anonymous-sessions)** — guest browsing/cart activity is synced into Auth0's Anonymous Sessions (beta) directly from the browser, via a dedicated public client so Auth0's own cookie can be set for a later handoff (`lib/anon-session-client.ts`). By the time this guest signs up, that activity is available as `event.anonymous_session.metadata` in a Post-Login Action.

### 2. [Checking out as a guest](https://maison.westondemos.co.uk/checkout)
- A guest order gets a `guest_session_id` with no account required (`lib/guest-orders.ts`).

### 3. Turning that order into an account
- **[Passkeys](https://auth0.com/docs/authenticate/database-connections/passkeys/passkey-apis)** — one-tap account creation right after guest checkout confirmation (`components/checkout/guest-passkey-promotion.tsx`, registration via `POST /passkey/register` in `lib/mcp/signup.ts`).
- **[Passwordless (email OTP)](https://auth0.com/docs/authenticate/database-connections/auth-api-passwordless-db-connections) with built-in login/signup disambiguation** — offered as an alternative to a passkey in the same promotion (`lib/auth0-otp-signup.ts`). Because it's verified against the same database connection normal signups use, with `allow_signup` enabled, the *same* verification step naturally handles both directions: someone who starts from "sign in" but has no account yet gets one created the moment they verify their code, and someone who starts from "create account" but already holds one (say, from an earlier guest-checkout signup) is simply logged into the existing account instead of a duplicate being created. There's no separate "which flow is this" decision anywhere — the OTP verification itself is the decision point.
- Either path claims the guest order onto the new account by matching `guest_session_id` (`app/api/auth/claim-guest-order/route.ts`).
- **Progressive profiling via [Auth0 Forms](https://auth0.com/docs/customize/forms/configure-progressive-profile-form)** — rather than asking a brand-new account for a full profile up front, a Form can be [rendered mid-flow from a Post-Login Action](https://auth0.com/docs/customize/forms/render) (`api.prompt.render(':form_id')`) on a condition — e.g. a missing address — with submitted fields written to `user_metadata` in the Action's resume handler (`onContinuePostLogin`). This app already carries the exact signal such an Action would key off: the `prompt_profile=address`/`account_details` params already sent on login/signup redirects (`lib/checkout/prefill.ts`) — a real Form wired to that same condition on the tenant is the natural next step.
- **[ACUL](https://auth0.com/docs/customize/login-pages/advanced-customizations) (Advanced Customizations for Universal Login)** — for shoppers who stay on Universal Login rather than this app's own custom OTP UI, the same screens — login, signup, OTP entry — can be rebuilt as fully on-brand React components via a companion project (`@auth0/auth0-acul-js`), right down to a language picker wired to the SDK's own `changeLanguage()`.

### 4. Coming back and signing in
- **[Federated login](https://auth0.com/docs/authenticate/identity-providers/social-identity-providers) (cross-brand SSO)** — on Veridian, a customer signs in with their Maison identity rather than creating a separate Veridian account. Veridian and Maison are separate Auth0 applications on the *same* tenant, so a Maison login carries straight over — no social IdP or explicit federation connection required.
- **Discoverable-credential [passkey login](https://auth0.com/docs/api/authentication/passkey/challenge)** — a returning guest with a passkey already registered gets a silent, no-username login prompt right on the checkout page (`lib/auth0-passkey-login.ts`, `POST /passkey/challenge`).

### 5. [Managing the account](https://maison.westondemos.co.uk/account)
- **[My Account API](https://auth0.com/docs/manage-users/my-account-api)** — self-service authentication-method management (TOTP, phone/SMS, passkeys) and connected-accounts management, all DPoP-aware (`lib/auth0-myaccount.ts`).
- **Connected accounts ([Token Vault](https://auth0.com/docs/secure/call-apis-on-users-behalf/token-vault/connected-accounts-for-token-vault))** — separately from signing in, a signed-in user can link a Google account from the account page to grant the AI agent delegated access to their Google Calendar later. The connect flow runs through the My Account API (`initiateConnectedAccount`/`completeConnectedAccount`, `app/api/account/connected-accounts/*`, `app/auth/connect/route.ts` for the popup variant), including a base `connect_uri` plus a one-time `ticket` that has to be combined into the real redirect target. Once linked, `getAccessTokenForConnection({ connection: "google-oauth2" })` mints a Google-scoped token on demand (`lib/auth0-ai.ts`) — the app never handles a Google credential directly.
- **[Step-up authentication](https://auth0.com/docs/secure/multi-factor-authentication/step-up-authentication/configure-step-up-authentication-for-apis) via sensitive scopes** — changing the delivery address requires a scope (`update:address`) that a tenant-side Action refuses to grant without a fresh MFA challenge; presence of the scope on the returned token is itself the proof step-up happened (`app/(store)/account/page.tsx`, `lib/checkout/prefill.ts`, `auth0-actions/post-login-stepup-address.js`).
- **Custom session store & [back-channel logout](https://auth0.com/docs/authenticate/login/logout/back-channel-logout)** — sessions persist to Supabase instead of the SDK's default cookie store, with `deleteByLogoutToken` support so a logout event elsewhere invalidates the session here too (`lib/auth0-session-store.ts`).
- **[Refresh token exchange](https://auth0.com/docs/secure/tokens/refresh-tokens/multi-resource-refresh-token) for [sender-constrained](https://auth0.com/docs/secure/sender-constraining/demonstrating-proof-of-possession-dpop) API access** — the storefront never gets a general-purpose access token for the Orders API up front. When it needs one, the SDK exchanges the single refresh token from login (`grant_type=refresh_token`, `audience` set to the Orders API) for a fresh access token scoped to it — the same refresh token also covers the My Account API audience this way (Multi-Resource Refresh Tokens), no re-consent needed. Because `useDPoP` is enabled (`lib/auth0.ts`), that exchange itself is DPoP-proofed, and the resulting access token comes back with a `cnf.jkt` claim binding it to that specific key — it's **sender-constrained**, not a plain bearer token: holding the token alone isn't enough to use it. The Orders API (`lib/api/auth-orders.ts`) enforces exactly that on every call — matching the token's `cnf.jkt` against a fresh DPoP proof (signature, `htm`/`htu`/`iat`/`jti` anti-replay, `ath` hash) presented alongside it — so a leaked access token is useless without the private key that originally requested it.

### 6. Paying with Maison Credit at [a partner store (Veridian)](https://veridian.westondemos.co.uk/checkout)
- **[Pushed](https://auth0.com/docs/get-started/authentication-and-authorization-flow/authorization-code-flow/authorization-code-flow-with-par) & [Rich Authorization Requests](https://auth0.com/docs/get-started/authentication-and-authorization-flow/authorization-code-flow/authorization-code-flow-with-rar) (RFC 9126 / RFC 9396)** — Veridian's checkout builds a `veridian_purchase` `authorization_details` payload (merchant, amount, line items) and *pushes* it to Maison's `/oauth/par` endpoint before ever redirecting the browser — the transaction being authorized never appears in a URL and can't be tampered with in transit.
- **[DPoP](https://auth0.com/docs/secure/sender-constraining/demonstrating-proof-of-possession-dpop) (RFC 9449)** — that pushed request, and the token exchange that follows it, is proof-of-possession bound end to end via a `dpop_jkt`.
- **[Step-up authentication](https://auth0.com/docs/secure/multi-factor-authentication/step-up-authentication)** — the same sensitive-scope mechanism as address changes, applied tenant-side: purchases over £500 force an MFA challenge before Maison's credit facility will authorize them (`auth0-actions/post-login-stepup-payment-amount.js`).

### 7. Shopping via an AI agent instead of the UI
- **Internal AI agent** — an in-app shopping assistant (Vercel AI SDK, Gemini/Claude) with tools for product search and order creation (`app/api/agent/route.ts`), built on [Auth0 for AI Agents](https://auth0.com/docs/get-started/auth0-for-ai-agents).
- **Connected accounts (Token Vault) in agent tool calls** — the agent's `schedule_delivery_reminder` tool needs the Google Calendar access a customer may have linked back in account management (§5). It calls the same `getAccessTokenForConnection({ connection: "google-oauth2" })` to get a Google-scoped token on demand (`lib/agent/calendar-tool.ts`, `lib/auth0-ai.ts`) — no separate agent-specific credential. If the account isn't linked yet, `@auth0/ai`'s `TokenVaultInterrupt` pauses the tool call mid-conversation and prompts the user to connect their account right there in the chat, then resumes automatically once linked, instead of failing the request outright.
- **Transactional approval** — two mechanisms, same purpose: high-value purchases pause for explicit approval rather than executing immediately. The in-app agent uses `@auth0/ai-vercel`'s async-authorization interrupts (`lib/auth0-ai.ts`); the MCP tool path uses a hand-rolled [CIBA](https://auth0.com/docs/get-started/authentication-and-authorization-flow/client-initiated-backchannel-authentication-flow) flow (`POST /bc-authorize`, polling `/oauth/token` with `urn:openid:params:grant-type:ciba`), carrying the same Rich Authorization Details as the purchase itself (`lib/mcp/ciba.ts`).
- **[On-behalf-of token exchange](https://auth0.com/docs/secure/call-apis-on-users-behalf/on-behalf-of-token-exchange) (RFC 8693)** — before either agent path calls the Orders API, the agent's own access token (audience: MCP) is exchanged for an Orders-API-audience token with `orders:read orders:write` scope (`lib/mcp/orders-client.ts`).
- **DPoP-secured, sender-constrained API security** — same enforcement as §5: the Orders API only accepts DPoP-bound access tokens with a matching `cnf.jkt`, verified with full anti-replay checks (`lib/api/auth-orders.ts`), whether the caller is the storefront, the in-app agent, or an external one.

### 8. Letting a 3rd-party agent shop on the customer's behalf
- **[MCP](https://auth0.com/docs/get-started/auth0-for-ai-agents)** — a Model Context Protocol server (`app/api/[transport]/route.ts`) exposes the same product-search and ordering tools over Streamable HTTP to external clients like Claude.ai or the MCP Inspector, not just the in-app agent — documented at [/docs/mcp](https://maison.westondemos.co.uk/docs/mcp).
- **API security for agents** — the MCP resource server verifies bearer/DPoP tokens against RFC 9728 Protected Resource Metadata (`.well-known/oauth-protected-resource`) and RFC 8414 Authorization Server Metadata, so any MCP client goes through the same verification as a normal API call.

### Tying every step together: [correlation IDs](https://auth0.com/docs/authenticate/login/configure-correlation-id)
Every single redirect to `/authorize` from this app — login, signup, step-up, address verification, connected-accounts linking — carries a `correlation_id` custom parameter, injected centrally rather than at each call site (`withCorrelationId` in `app/auth/[auth0]/route.ts`, applied to every `/auth/login` request regardless of which flow sent the user there). Live-verified: it shows up on the actual `/authorize` URL Auth0 receives. The same ID is then traceable end to end in Auth0's tenant logs (`log.references.correlation_id`) and available inside Actions as `event.transaction.correlation_id` — so a single user session across login → step-up → an agent's CIBA approval can be tied together by one value, even though each is a separate authorization transaction.

### Not yet implemented: [Experiment Center](https://auth0.com/docs/customize/experiment-center/overview)
This app doesn't A/B test anything today, but it's a natural fit: Experiment Center is Auth0's native experimentation engine for the login/signup flow — a feature flag (baseline + variations) wrapped in an experiment (percentage or segment-based traffic split), with each user stuck deterministically to one variation and every auth event enriched with `details.experiment` metadata for analysis in tenant logs. It plugs into the exact same `post_login`/`pre_user_registration` Action triggers this app already uses for step-up (§5, §6) via an `ExperimentContext` object, with no new infrastructure required. The obvious candidate: A/B-testing the guest-checkout → account-creation promotion (§3) — passkey-first vs. OTP-first framing — since that's a real conversion decision this app currently makes without measuring it. Caveat: it's beta and explicitly dev-tenant-only today ("Production tenants are not supported"), one active experiment per tenant, winners promoted manually — a good next step to demo, not yet a production capability.

## Getting Started

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

## Learn More

- [Next.js Documentation](https://nextjs.org/docs)
- [Auth0 Documentation](https://auth0.com/docs)
- [v0 Documentation](https://v0.app/docs)

This repository is linked to a [v0](https://v0.app) project — start new chats there to make changes, and v0 will push commits directly to this repo.

[Continue working on v0 →](https://v0.app/chat/projects/prj_NOkhwDzDUzh3l67W4b4XtM3YjuCp)
