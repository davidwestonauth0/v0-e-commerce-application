import { type NextRequest } from "next/server"
import { auth0 } from "@/lib/auth0"

export async function proxy(request: NextRequest) {
  // If Auth0 is not configured, just continue without authentication
  if (!auth0) {
    return
  }

  // /auth/* routes are handled by app/auth/[auth0]/route.ts (Node.js runtime)
  // so that OIDC discovery can make outbound HTTPS requests. The Edge Runtime
  // used by this proxy gets ECONNRESET from login.maison.westondemos.co.uk
  // due to undici connection behaviour in the Turbopack dev sandbox.
  return await auth0.middleware(request)
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico, sitemap.xml, robots.txt (metadata files)
     * - api/mcp (MCP server has its own auth)
     * - api/products, api/orders (public API)
     * - api/kiosk (device-flow endpoints — kiosk has no session yet by design)
     * - kiosk (the kiosk screen itself — no login gate; see app/kiosk/page.tsx)
     * - auth (handled by app/auth/[auth0]/route.ts in Node.js runtime)
     */
    "/((?!_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt|api/mcp|api/products|api/orders|api/agent|api/kiosk|kiosk|\\.well-known|auth).*)"
  ]
}
