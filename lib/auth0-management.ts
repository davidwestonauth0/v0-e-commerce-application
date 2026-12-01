import "server-only"
import { getCanonicalDomain } from "@/lib/auth0"

export class ManagementApiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
    this.name = "ManagementApiError"
  }
}

let cachedToken: { token: string; expiresAt: number } | null = null

async function getManagementApiToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 60_000) {
    return cachedToken.token
  }

  // Reuses this app's own RWA client rather than a dedicated M2M application
  // — it must be authorized for the Management API (client_credentials grant
  // with at least update:users) on the tenant side for this to work.
  const clientId = process.env.AUTH0_CLIENT_ID ?? ""
  const clientSecret = process.env.AUTH0_CLIENT_SECRET ?? ""
  if (!clientId || !clientSecret) {
    throw new ManagementApiError(
      "AUTH0_CLIENT_ID / AUTH0_CLIENT_SECRET are not configured",
    )
  }

  const domain = getCanonicalDomain()
  const res = await fetch(`https://${domain}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      grant_type: "client_credentials",
      client_id: clientId,
      client_secret: clientSecret,
      audience: `https://${domain}/api/v2/`,
    }),
  })

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string; error_description?: string }
    throw new ManagementApiError(
      err.error_description ?? err.error ?? `Failed to get Management API token (${res.status})`,
      res.status,
    )
  }

  const data = (await res.json()) as { access_token?: string; expires_in?: number }
  if (!data.access_token) {
    throw new ManagementApiError("Management API token response is missing access_token")
  }
  cachedToken = {
    token: data.access_token,
    expiresAt: Date.now() + (data.expires_in ?? 86400) * 1000,
  }
  return cachedToken.token
}

async function patchUser(userId: string, body: Record<string, unknown>): Promise<void> {
  const token = await getManagementApiToken()
  const domain = getCanonicalDomain()

  const res = await fetch(`https://${domain}/api/v2/users/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  })

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
    throw new ManagementApiError(
      err.message ?? err.error ?? `Failed to update user (${res.status})`,
      res.status,
    )
  }
}

export interface AddressUpdate {
  street: string
  city: string
  county?: string
  postcode: string
  country: string
  givenName?: string
  familyName?: string
}

// Writes both the flat custom claims and a nested `address` object into
// user_metadata. The nested object's keys (street/town/city/county/postcode)
// match the live tenant Post-Login Action exactly — confirmed by reading its
// actual source, not assumed. It reads `address.street`/`address.town` for
// the flat street/city claims but `address.city`/`address.county` again when
// composing its JSON-string `address` claim, so both `town` and `city` (and
// both spellings it happens to use) are included to satisfy every reference.
//
// given_name/family_name are standard Auth0 user profile fields, not
// metadata — set at the top level of the PATCH body, not nested.
export async function updateUserAddress(userId: string, address: AddressUpdate): Promise<void> {
  await patchUser(userId, {
    ...(address.givenName && { given_name: address.givenName }),
    ...(address.familyName && { family_name: address.familyName }),
    user_metadata: {
      street: address.street,
      city: address.city,
      county: address.county ?? "",
      postcode: address.postcode,
      country: address.country,
      address: {
        street: address.street,
        town: address.city,
        city: address.city,
        county: address.county ?? "",
        postcode: address.postcode,
        country: address.country,
      },
    },
  })
}

// Called after a successful OTP verification against the database
// connection — that's the one flow that actually proves the user controls
// this email address (passkey registration doesn't touch email at all, so
// never calls this). Covers both the guest-signup path and the standalone
// "verify your email" card on the account page, since both go through the
// same otp/complete route.
export async function markEmailVerified(userId: string): Promise<void> {
  await patchUser(userId, { email_verified: true })
}

// --- Debug widget: toggle custom email/phone providers on/off ---
// Backs components/store/provider-toggle-debug.tsx. Both providers are
// tenant-wide settings (not user-scoped), so unlike everything else in this
// file there's no userId involved — just flip whatever provider is
// currently configured for OTP delivery during a demo.

export interface EmailProviderStatus {
  configured: boolean
  name?: string
  enabled?: boolean
}

// GET /emails/provider requires read:email_provider (distinct from
// update:email_provider, needed for the PATCH below — both must be
// authorized on the client-credentials grant for this widget to work).
// 404s when no provider has ever been configured on the tenant — treated
// as "nothing to toggle" rather than an error.
export async function getEmailProviderStatus(): Promise<EmailProviderStatus> {
  const token = await getManagementApiToken()
  const domain = getCanonicalDomain()

  const res = await fetch(`https://${domain}/api/v2/emails/provider`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (res.status === 404) return { configured: false }
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
    throw new ManagementApiError(
      err.message ?? err.error ?? `Failed to get email provider (${res.status})`,
      res.status,
    )
  }
  const data = (await res.json()) as { name?: string; enabled?: boolean }
  return { configured: true, name: data.name, enabled: data.enabled }
}

// PATCH /emails/provider — `name` isn't required by Auth0 for a bare
// enabled/disabled toggle (at least one field must be present, but it
// doesn't have to be every field), so this never touches credentials.
export async function setEmailProviderEnabled(enabled: boolean): Promise<void> {
  const token = await getManagementApiToken()
  const domain = getCanonicalDomain()

  const res = await fetch(`https://${domain}/api/v2/emails/provider`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ enabled }),
  })
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
    throw new ManagementApiError(
      err.message ?? err.error ?? `Failed to update email provider (${res.status})`,
      res.status,
    )
  }
}

export interface PhoneProviderStatus {
  configured: boolean
  id?: string
  name?: string
  disabled?: boolean
}

// GET /branding/phone/providers — a list endpoint (a tenant could in theory
// have more than one), but every tenant this app targets has at most the
// single custom/Twilio provider configured for passwordless SMS, so this
// surfaces just the first entry.
export async function getPhoneProviderStatus(): Promise<PhoneProviderStatus> {
  const token = await getManagementApiToken()
  const domain = getCanonicalDomain()

  const res = await fetch(`https://${domain}/api/v2/branding/phone/providers`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
    throw new ManagementApiError(
      err.message ?? err.error ?? `Failed to get phone providers (${res.status})`,
      res.status,
    )
  }
  const data = (await res.json()) as { providers?: Array<{ id: string; name: string; disabled: boolean }> }
  const provider = data.providers?.[0]
  if (!provider) return { configured: false }
  return { configured: true, id: provider.id, name: provider.name, disabled: provider.disabled }
}

// PATCH /branding/phone/providers/{id} — note the inverted polarity vs. the
// email provider: this API uses `disabled`, not `enabled`.
export async function setPhoneProviderDisabled(providerId: string, disabled: boolean): Promise<void> {
  const token = await getManagementApiToken()
  const domain = getCanonicalDomain()

  const res = await fetch(
    `https://${domain}/api/v2/branding/phone/providers/${encodeURIComponent(providerId)}`,
    {
      method: "PATCH",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ disabled }),
    },
  )
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
    throw new ManagementApiError(
      err.message ?? err.error ?? `Failed to update phone provider (${res.status})`,
      res.status,
    )
  }
}

// --- Debug widget: tenant-wide MFA policy (never/always) ---
// Backs ProviderToggleDebug. GET/PUT /guardian/policies — the array-shaped
// tenant MFA policy endpoint: `["all-applications"]` means every login must
// complete MFA, `[]` means MFA is never enforced tenant-wide. Confidence-
// score-based adaptive MFA is a separate, richer policy shape this toggle
// doesn't expose — just the on/off switch.

export type MfaPolicy = "always" | "never"

export async function getMfaPolicy(): Promise<MfaPolicy> {
  const token = await getManagementApiToken()
  const domain = getCanonicalDomain()

  const res = await fetch(`https://${domain}/api/v2/guardian/policies`, {
    headers: { Authorization: `Bearer ${token}` },
  })
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
    throw new ManagementApiError(
      err.message ?? err.error ?? `Failed to get MFA policy (${res.status})`,
      res.status,
    )
  }
  const data = (await res.json()) as string[]
  return data.includes("all-applications") ? "always" : "never"
}

export async function setMfaPolicy(policy: MfaPolicy): Promise<void> {
  const token = await getManagementApiToken()
  const domain = getCanonicalDomain()

  const res = await fetch(`https://${domain}/api/v2/guardian/policies`, {
    method: "PUT",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(policy === "always" ? ["all-applications"] : []),
  })
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
    throw new ManagementApiError(
      err.message ?? err.error ?? `Failed to set MFA policy (${res.status})`,
      res.status,
    )
  }
}

// --- Debug widget: toggle the database connection's identifier attributes
// and authentication methods ---
// Backs components/store/connection-config-debug.tsx. Deliberately does NOT
// expose password complexity/policy — that's a separate concern and would
// overcrowd this widget. Field shapes below match the exact Management API
// schema for options.attributes / options.authentication_methods
// (https://auth0.com/docs/api/management/v2/connections/patch-connections-by-id).

export type SignupStatus = "required" | "optional" | "inactive"

export interface ConnectionConfigStatus {
  connectionId: string
  name: string
  authMethods: {
    passwordEnabled: boolean
    passkeyEnabled: boolean
    emailOtpEnabled: boolean
    phoneOtpEnabled: boolean
  }
  attributes: {
    email: {
      identifierActive: boolean
      // EA field (options.attributes.email.identifier.default_method) — which
      // method is used by default when email is the login identifier and
      // more than one is enabled on the connection.
      defaultMethod: "password" | "email_otp"
      verificationMethod: "link" | "otp"
      signupStatus: SignupStatus
      signupVerificationActive: boolean
      profileRequired: boolean
    }
    phoneNumber: {
      identifierActive: boolean
      // EA field (options.attributes.phone_number.identifier.default_method).
      defaultMethod: "password" | "phone_otp"
      signupStatus: SignupStatus
      signupVerificationActive: boolean
      profileRequired: boolean
    }
    username: {
      identifierActive: boolean
      signupStatus: SignupStatus
      profileRequired: boolean
    }
  }
}

interface RawConnection {
  id: string
  name: string
  options: Record<string, any>
}

async function getDbConnection(): Promise<RawConnection> {
  const token = await getManagementApiToken()
  const domain = getCanonicalDomain()
  const name = process.env.AUTH0_DB_CONNECTION || "Username-Password-Authentication"

  const url = new URL(`https://${domain}/api/v2/connections`)
  url.searchParams.set("name", name)

  const res = await fetch(url, { headers: { Authorization: `Bearer ${token}` } })
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
    throw new ManagementApiError(
      err.message ?? err.error ?? `Failed to get connection (${res.status})`,
      res.status,
    )
  }
  const data = (await res.json()) as Array<{ id: string; name: string; options?: Record<string, any> }>
  const conn = data[0]
  if (!conn) throw new ManagementApiError(`Connection "${name}" not found`)
  return { id: conn.id, name: conn.name, options: conn.options ?? {} }
}

function toConnectionConfigStatus(conn: RawConnection): ConnectionConfigStatus {
  const authenticationMethods = conn.options.authentication_methods ?? {}
  const attributes = conn.options.attributes ?? {}
  const email = attributes.email ?? {}
  const phoneNumber = attributes.phone_number ?? {}
  const username = attributes.username ?? {}
  return {
    connectionId: conn.id,
    name: conn.name,
    authMethods: {
      passwordEnabled: authenticationMethods.password?.enabled ?? true,
      passkeyEnabled: authenticationMethods.passkey?.enabled ?? false,
      emailOtpEnabled: authenticationMethods.email_otp?.enabled ?? false,
      phoneOtpEnabled: authenticationMethods.phone_otp?.enabled ?? false,
    },
    attributes: {
      email: {
        identifierActive: email.identifier?.active ?? true,
        defaultMethod: email.identifier?.default_method ?? "password",
        verificationMethod: email.verification_method ?? "link",
        signupStatus: email.signup?.status ?? "required",
        signupVerificationActive: email.signup?.verification?.active ?? true,
        profileRequired: email.profile_required ?? false,
      },
      phoneNumber: {
        identifierActive: phoneNumber.identifier?.active ?? false,
        defaultMethod: phoneNumber.identifier?.default_method ?? "password",
        signupStatus: phoneNumber.signup?.status ?? "inactive",
        signupVerificationActive: phoneNumber.signup?.verification?.active ?? false,
        profileRequired: phoneNumber.profile_required ?? false,
      },
      username: {
        identifierActive: username.identifier?.active ?? false,
        signupStatus: username.signup?.status ?? "inactive",
        profileRequired: username.profile_required ?? false,
      },
    },
  }
}

export async function getConnectionConfigStatus(): Promise<ConnectionConfigStatus> {
  return toConnectionConfigStatus(await getDbConnection())
}

async function patchConnectionOptions(connectionId: string, options: Record<string, any>): Promise<void> {
  const token = await getManagementApiToken()
  const domain = getCanonicalDomain()

  const res = await fetch(`https://${domain}/api/v2/connections/${encodeURIComponent(connectionId)}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ options }),
  })
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
    throw new ManagementApiError(
      err.message ?? err.error ?? `Failed to update connection (${res.status})`,
      res.status,
    )
  }
}

// Options is replaced wholesale by the PATCH, not deep-merged by Auth0 — so
// every setter here re-fetches the connection first and spreads the one
// nested field it's changing back into the full options object, rather than
// sending a bare `{ authentication_methods: { password: { enabled } } }`
// that would silently wipe out passkey_options, attributes, etc.
async function updateConnectionAuthMethod(
  method: "password" | "passkey" | "email_otp" | "phone_otp",
  updater: (current: Record<string, any>) => Record<string, any>,
): Promise<ConnectionConfigStatus> {
  const conn = await getDbConnection()
  const current = conn.options.authentication_methods?.[method] ?? {}
  const authentication_methods = { ...(conn.options.authentication_methods ?? {}), [method]: updater(current) }
  await patchConnectionOptions(conn.id, { ...conn.options, authentication_methods })
  return toConnectionConfigStatus({ ...conn, options: { ...conn.options, authentication_methods } })
}

async function updateConnectionAttribute(
  attribute: "email" | "phone_number" | "username",
  updater: (current: Record<string, any>) => Record<string, any>,
): Promise<ConnectionConfigStatus> {
  const conn = await getDbConnection()
  const current = conn.options.attributes?.[attribute] ?? {}
  const attributes = { ...(conn.options.attributes ?? {}), [attribute]: updater(current) }
  await patchConnectionOptions(conn.id, { ...conn.options, attributes })
  return toConnectionConfigStatus({ ...conn, options: { ...conn.options, attributes } })
}

export function setConnectionAuthMethodEnabled(
  method: "password" | "passkey" | "email_otp" | "phone_otp",
  enabled: boolean,
): Promise<ConnectionConfigStatus> {
  return updateConnectionAuthMethod(method, (cur) => ({ ...cur, enabled }))
}

export function setConnectionIdentifierActive(
  attribute: "email" | "phone_number" | "username",
  active: boolean,
): Promise<ConnectionConfigStatus> {
  return updateConnectionAttribute(attribute, (cur) => ({
    ...cur,
    identifier: { ...cur.identifier, active },
  }))
}

export function setConnectionEmailVerificationMethod(
  verificationMethod: "link" | "otp",
): Promise<ConnectionConfigStatus> {
  return updateConnectionAttribute("email", (cur) => ({ ...cur, verification_method: verificationMethod }))
}

export function setConnectionEmailDefaultMethod(defaultMethod: "password" | "email_otp"): Promise<ConnectionConfigStatus> {
  return updateConnectionAttribute("email", (cur) => ({
    ...cur,
    identifier: { ...cur.identifier, default_method: defaultMethod },
  }))
}

export function setConnectionPhoneDefaultMethod(defaultMethod: "password" | "phone_otp"): Promise<ConnectionConfigStatus> {
  return updateConnectionAttribute("phone_number", (cur) => ({
    ...cur,
    identifier: { ...cur.identifier, default_method: defaultMethod },
  }))
}

export function setConnectionSignupStatus(
  attribute: "email" | "phone_number" | "username",
  status: SignupStatus,
): Promise<ConnectionConfigStatus> {
  return updateConnectionAttribute(attribute, (cur) => ({
    ...cur,
    signup: { ...cur.signup, status },
  }))
}

export function setConnectionSignupVerificationActive(
  attribute: "email" | "phone_number",
  active: boolean,
): Promise<ConnectionConfigStatus> {
  return updateConnectionAttribute(attribute, (cur) => ({
    ...cur,
    signup: { ...cur.signup, verification: { ...cur.signup?.verification, active } },
  }))
}

export function setConnectionAttributeProfileRequired(
  attribute: "email" | "phone_number" | "username",
  profileRequired: boolean,
): Promise<ConnectionConfigStatus> {
  return updateConnectionAttribute(attribute, (cur) => ({ ...cur, profile_required: profileRequired }))
}

export interface ManagementUserSummary {
  user_id: string
  email: string
  name?: string
}

// Used by the admin impersonation search page. Returns just enough to
// confirm identity before an admin commits to impersonating someone — never
// the full user record.
export async function searchUsersByEmail(email: string): Promise<ManagementUserSummary[]> {
  const token = await getManagementApiToken()
  const domain = getCanonicalDomain()

  const url = new URL(`https://${domain}/api/v2/users`)
  url.searchParams.set("q", `email:"${email}"`)
  url.searchParams.set("search_engine", "v3")
  url.searchParams.set("fields", "user_id,email,name")
  url.searchParams.set("include_fields", "true")

  console.log("[auth0-management] searchUsersByEmail request:", { url: url.toString(), email })

  const res = await fetch(url, {
    headers: { Authorization: `Bearer ${token}` },
  })
  const rawBody = await res.text()
  console.log("[auth0-management] searchUsersByEmail response:", {
    status: res.status,
    body: rawBody,
  })
  if (!res.ok) {
    const err = JSON.parse(rawBody || "{}") as { message?: string; error?: string }
    throw new ManagementApiError(
      err.message ?? err.error ?? `Failed to search users (${res.status})`,
      res.status,
    )
  }
  return JSON.parse(rawBody) as ManagementUserSummary[]
}
