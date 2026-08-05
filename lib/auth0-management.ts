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

export interface AddressUpdate {
  street: string
  city: string
  county?: string
  postcode: string
  country: string
}

// Writes both the flat custom claims and the OIDC `address` shape into
// user_metadata, covering both forms lib/checkout/prefill.ts's
// prefillFromUser already knows how to read off the ID token. Which of these
// the tenant's Post-Login Action actually surfaces as claims is unverified —
// adjust based on what shows up live.
export async function updateUserAddress(userId: string, address: AddressUpdate): Promise<void> {
  const token = await getManagementApiToken()
  const domain = getCanonicalDomain()

  const res = await fetch(`https://${domain}/api/v2/users/${encodeURIComponent(userId)}`, {
    method: "PATCH",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      user_metadata: {
        street: address.street,
        city: address.city,
        county: address.county ?? "",
        postcode: address.postcode,
        country: address.country,
        address: {
          street_address: address.street,
          locality: address.city,
          region: address.county ?? "",
          postal_code: address.postcode,
          country: address.country,
        },
      },
    }),
  })

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { message?: string; error?: string }
    throw new ManagementApiError(
      err.message ?? err.error ?? `Failed to update address (${res.status})`,
      res.status,
    )
  }
}
