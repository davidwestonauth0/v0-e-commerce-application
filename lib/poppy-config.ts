import type { PoppyConfig } from "@auth0/nextjs-auth0/types"
import { AUTH0_DOMAIN } from "@/lib/mcp/config"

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
      // fall through to production storefront host
    }
  }
  return "maison.westondemos.co.uk"
}

export const poppyConfig: PoppyConfig = {
  protocol_version: "1.0",
  organization: {
    name: "Maison",
    domain: getStorefrontHost(),
  },
  auth: {
    issuer: `https://${AUTH0_DOMAIN}/`,
    scopes: {
      "orders:read": "See your Maison orders and their status. Read only.",
      "orders:write": "Place Maison orders on your behalf.",
      "poppy:browser-sign-in": "Use the Maison website on your behalf, with the permissions you approve.",
    },
    scope_hints: {
          "orders:read": { changes: "none", personal_data: true },
          "orders:write": { changes: "irreversible", personal_data: true },
          "poppy:browser-sign-in": { changes: "reversible", personal_data: true },
        },
  },
  // Optional: only add an entry here if you serve a live OpenAPI JSON doc,
  // e.g. { type: "openapi", url: "https://maison.westondemos.co.uk/openapi.json", description: "Maison Orders API" }
  apis: [],
  web: {
    browser_session_endpoint:
      "https://login.maison.westondemos.co.uk/poppy/F16Xf3jaHCNO3s0DM88KvknXlz58A4FC/browser-session",
    unscoped: false,
  },
}
