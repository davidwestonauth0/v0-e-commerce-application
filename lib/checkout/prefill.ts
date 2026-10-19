import type { User } from "@auth0/nextjs-auth0/types"

interface OidcAddressClaim {
  street_address?: string
  locality?: string
  region?: string
  postal_code?: string
  country?: string
}

interface CustomAddressClaim {
  street?: string
  city?: string
  county?: string
  postcode?: string
  country?: string
}

type AddressClaim = OidcAddressClaim & CustomAddressClaim

function parseAddressClaim(raw: unknown): AddressClaim | undefined {
  if (!raw) return undefined
  if (typeof raw === "string") {
    try {
      const parsed = JSON.parse(raw) as unknown
      if (parsed && typeof parsed === "object") return parsed as AddressClaim
    } catch {
      return undefined
    }
    return undefined
  }
  if (typeof raw === "object") return raw as AddressClaim
  return undefined
}

export interface CheckoutPrefill {
  email: string
  first_name: string
  last_name: string
  address_line1: string
  address_line2: string
  city: string
  state: string
  postal_code: string
  country: string
  hasAddressClaim: boolean
}

// Keep this in sync with lib/auth0.ts authorizationParameters.scope so a
// scope-upgrade redirect doesn't drop scopes the session already has — Auth0
// returns only what's asked for, so omitting orders:read here would silently
// downgrade the session.
// TEST: online_access swap — see lib/auth0.ts's matching comment. Revert
// alongside that one.
export const SESSION_SCOPE =
  "openid profile email address online_access orders:read orders:write"

function emptyPrefill(): CheckoutPrefill {
  return {
    email: "",
    first_name: "",
    last_name: "",
    address_line1: "",
    address_line2: "",
    city: "",
    state: "",
    postal_code: "",
    country: "GB",
    hasAddressClaim: false,
  }
}

function splitName(name: string | undefined): { first: string; last: string } {
  if (!name) return { first: "", last: "" }
  const trimmed = name.trim()
  const idx = trimmed.indexOf(" ")
  if (idx === -1) return { first: trimmed, last: "" }
  return { first: trimmed.slice(0, idx), last: trimmed.slice(idx + 1) }
}

export function prefillFromUser(user: User | null | undefined): CheckoutPrefill {
  if (!user) return emptyPrefill()
  const a = parseAddressClaim(user.address)
  const split = splitName(user.name)

  // Auth0 Action also sets individual flat claims alongside the address JSON —
  // use them as fallbacks in case the address claim is absent or partially parsed.
  const flatStreet = user.street as string | undefined
  const flatCity = (user.city as string | undefined)
  const flatCounty = user.county as string | undefined
  const flatPostcode = user.postcode as string | undefined
  const flatCountry = user.country as string | undefined

  const street = a?.street_address ?? a?.street ?? flatStreet ?? ""
  const city = a?.locality ?? a?.city ?? flatCity ?? ""
  const state = a?.region ?? a?.county ?? flatCounty ?? ""
  const postal = a?.postal_code ?? a?.postcode ?? flatPostcode ?? ""
  const country = a?.country ?? flatCountry ?? "GB"
  return {
    email: user.email ?? "",
    first_name: (user.given_name as string | undefined) ?? split.first,
    last_name: (user.family_name as string | undefined) ?? split.last,
    address_line1: street,
    address_line2: "",
    city,
    state,
    postal_code: postal,
    country,
    hasAddressClaim: Boolean(street && city && postal),
  }
}

function base64UrlEncode(str: string): string {
  if (typeof window === "undefined") {
    return Buffer.from(str, "utf8")
      .toString("base64")
      .replace(/\+/g, "-")
      .replace(/\//g, "_")
      .replace(/=+$/, "")
  }
  let binary = ""
  const bytes = new TextEncoder().encode(str)
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

export interface CheckoutFormSnapshot {
  email: string
  first_name: string
  last_name: string
  address_line1: string
  address_line2: string
  city: string
  state: string
  postal_code: string
  country: string
}

export function buildGuestConfirmationUrl(orderNumber: string, email: string): string {
  const params = new URLSearchParams({
    order: orderNumber,
    guest: "1",
    email: base64UrlEncode(email),
  })
  return `/order-confirmation?${params.toString()}`
}

/**
 * Build a /auth/login URL that triggers Auth0's signup flow with the form data
 * carried as a custom `account_details` query parameter (base64url-encoded JSON).
 * The Auth0 tenant is expected to have an Action / Form that consumes this
 * parameter to prefill the signup screen.
 *
 * Also mints and attaches `anon_transfer_token` (lib/anon-session-client.ts)
 * if a guest anonymous session exists — signup is this app's richest
 * personalization moment for that session's cart/browsing-interest
 * metadata, since post-login-anonymous-session.js reads it via
 * event.anonymous_session. Minting is best-effort: a guest with no
 * anonymous session (or a failed mint) still gets a normal signup URL, just
 * without that param.
 */
export async function buildSignupUrl(form: CheckoutFormSnapshot): Promise<string> {
  const accountDetails = base64UrlEncode(
    JSON.stringify({
      first_name: form.first_name,
      last_name: form.last_name,
      address_line1: form.address_line1,
      address_line2: form.address_line2 || undefined,
      city: form.city,
      state: form.state,
      postal_code: form.postal_code,
      country: form.country,
    }),
  )
  const params = new URLSearchParams({
    screen_hint: "signup",
    scope: SESSION_SCOPE,
    account_details: accountDetails,
    returnTo: "/checkout",
    correlation_id: crypto.randomUUID(),
  })
  if (form.email) {
    params.set("login_hint", form.email)
  }
  const { mintAnonymousTransferToken } = await import("@/lib/anon-session-client")
  const transferToken = await mintAnonymousTransferToken()
  if (transferToken) {
    params.set("anon_transfer_token", transferToken)
  }
  return `/auth/login?${params.toString()}`
}

/**
 * Build a /auth/login URL that bumps an existing session through Auth0's
 * progressive-profile flow to fill in the OIDC `address` claim. We re-request
 * the full SESSION_SCOPE so granted scopes (orders:read, orders:write, …) are
 * preserved on the new token — Auth0 issues only what's asked for.
 *
 * The custom `prompt_profile=address` param is the trigger the tenant-side
 * Action / Form keys off to render the profiling step. `prompt=login` would
 * force re-auth instead of profile collection, so we use a custom param.
 */
export function buildScopeUpgradeUrl(returnTo: string = "/checkout"): string {
  const params = new URLSearchParams({
    scope: SESSION_SCOPE,
    prompt_profile: "address",
    returnTo,
    correlation_id: crypto.randomUUID(),
  })
  return `/auth/login?${params.toString()}`
}

/**
 * Build a /auth/login URL requesting the `update:address` sensitive scope,
 * to trigger genuine step-up MFA (via a tenant-side Action keyed off this
 * scope — see auth0-actions/post-login-stepup-address.js) rather than the
 * progressive-profiling flow buildScopeUpgradeUrl triggers. No prompt_profile
 * — this is a real interactive re-auth, not a profile-collection step.
 */
export function buildAddressStepUpUrl(returnTo: string = "/account"): string {
  const params = new URLSearchParams({
    scope: `${SESSION_SCOPE} update:address`,
    returnTo,
    // Recognized by withCorrelationId in app/auth/[auth0]/route.ts, which
    // otherwise auto-injects one into every /auth/login request — this
    // journey should carry no correlation_id at all.
    skip_correlation_id: "1",
  })
  return `/auth/login?${params.toString()}`
}
