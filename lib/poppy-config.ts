import type { PoppyConfig } from "@auth0/nextjs-auth0/types"
import { AUTH0_DOMAIN, MCP_AUDIENCE, MCP_SUPPORTED_SCOPES } from "@/lib/mcp/config"

// The SDK only reads organization.domain and auth.issuer (see PoppyConfig's
// own doc comment) — everything else here is best-effort, for `auth0 poppy
// doctor` to check against the live tenant, not for the SDK itself.
//
// organization.domain is the storefront's OWN host (where this app serves
// /.well-known/poppy.json), not the Auth0 custom domain in AUTH0_DOMAIN —
// those are two different hosts for this app (see lib/auth0.ts's
// getCanonicalDomain() comment). Falls back to the known production
// storefront host used elsewhere for Smart Links (lib/kiosk-device-flow.ts,
// public/.well-known/assetlinks.json) when APP_BASE_URL isn't set or points
// to localhost during a local `next build` (NODE_ENV=production).
function isLocalHostname(hostname: string): boolean {
  return (
    hostname === "localhost" ||
    hostname === "127.0.0.1" ||
    hostname === "::1" ||
    hostname === "[::1]" ||
    hostname.endsWith(".local")
  )
}

function getStorefrontHost(): string {
  const appBaseUrl = process.env.APP_BASE_URL
  if (appBaseUrl) {
    try {
      const parsed = new URL(appBaseUrl)
      if (process.env.NODE_ENV !== "production" || !isLocalHostname(parsed.hostname)) {
        return parsed.host
      }
    } catch {
      // fall through to the hardcoded default below
    }
  }
  return "maison.westondemos.co.uk"
}

export const poppyConfig: PoppyConfig = {
  protocol_version: "1.0",
  organization: { name: "Maison", domain: getStorefrontHost() },
  auth: {
    issuer: `https://${AUTH0_DOMAIN}/`,
    scopes: {
      "offline_access": "Keep your agent signed in with a refresh token",
      "orders:read": "View your Maison orders",
      "orders:write": "Place orders on your behalf",
      "poppy:browser-sign-in": "Sign into Maison in a browser session on your behalf",
    },
  },
  apis: [],
  web: {
    browser_session_endpoint:
      "https://login.maison.westondemos.co.uk/poppy/F16Xf3jaHCNO3s0DM88KvknXlz58A4FC/browser-session",
    unscoped: true,
  },
}

// apis: [
//   {
//     audience: MCP_AUDIENCE,
//     scopes: [...MCP_SUPPORTED_SCOPES, "orders:write"],
//   },
// ],
