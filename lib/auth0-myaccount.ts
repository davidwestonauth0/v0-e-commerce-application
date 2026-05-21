import { auth0, getDomain } from "@/lib/auth0"

export interface AuthenticationMethod {
  id: string
  type: string
  confirmed?: boolean
  created_at?: string
  last_auth_at?: string
  name?: string
  email?: string
  phone_number?: string
  preferred_authentication_method?: string
  authentication_methods?: Array<{ id: string; type: string }>
  [key: string]: unknown
}

export class MyAccountApiError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message)
    this.name = "MyAccountApiError"
  }
}

const SCOPES = [
  "read:me:authentication_methods",
  "delete:me:authentication_methods",
].join(" ")

function getAudience(): string {
  const domain = getDomain()
  if (!domain) throw new MyAccountApiError("Auth0 domain is not configured")
  return `https://${domain}/me/`
}

function getBaseUrl(): string {
  const domain = getDomain()
  return `https://${domain}/me/v1`
}

async function getMyAccountToken(): Promise<string> {
  if (!auth0) throw new MyAccountApiError("Auth0 is not configured")
  try {
    const result = await auth0.getAccessToken({
      audience: getAudience(),
      scope: SCOPES,
      refresh: true,
    })
    return result.token
  } catch (err) {
    const message = err instanceof Error ? err.message : "Unknown error"
    throw new MyAccountApiError(
      `Could not obtain My Account API token (${message}). Check that the My Account API is activated and Multi-Resource Refresh Tokens are configured for this application.`
    )
  }
}

async function callMyAccountApi(
  path: string,
  init?: RequestInit
): Promise<Response> {
  const token = await getMyAccountToken()
  return fetch(`${getBaseUrl()}${path}`, {
    ...init,
    headers: {
      ...(init?.headers ?? {}),
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    cache: "no-store",
  })
}

export async function listAuthenticationMethods(): Promise<AuthenticationMethod[]> {
  const res = await callMyAccountApi("/authentication-methods")
  if (!res.ok) {
    throw new MyAccountApiError(
      `Failed to list authentication methods: ${res.status} ${res.statusText}`,
      res.status
    )
  }
  const data = (await res.json()) as
    | AuthenticationMethod[]
    | { authentication_methods?: AuthenticationMethod[] }
  return Array.isArray(data) ? data : data.authentication_methods ?? []
}

export async function deleteAuthenticationMethod(id: string): Promise<void> {
  const res = await callMyAccountApi(`/authentication-methods/${encodeURIComponent(id)}`, {
    method: "DELETE",
  })
  if (!res.ok && res.status !== 204) {
    throw new MyAccountApiError(
      `Failed to delete authentication method: ${res.status} ${res.statusText}`,
      res.status
    )
  }
}
