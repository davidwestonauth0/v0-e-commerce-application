import { type NextRequest } from "next/server"
import { auth0, ORDERS_AUDIENCE } from "@/lib/auth0"
import {
  getAudience as getMyAccountAudience,
  AUTH_METHODS_SCOPES,
  CA_SCOPES,
  PROFILE_SCOPES,
  CONSENTS_SCOPES,
} from "@/lib/auth0-myaccount"

export async function proxy(request: NextRequest) {
  // If Auth0 is not configured, just continue without authentication
  if (!auth0) {
    return
  }

  // /auth/* routes are handled by app/auth/[auth0]/route.ts (Node.js runtime)
  // so that OIDC discovery can make outbound HTTPS requests. The Edge Runtime
  // used by this proxy gets ECONNRESET from login.maison.westondemos.co.uk
  // due to undici connection behaviour in the Turbopack dev sandbox.
  const response = await auth0.middleware(request)

  // Warm every audience app/(store)/account/page.tsx's render will need a
  // token for, here in middleware where getAccessToken(req, res) CAN
  // persist a refreshed token set back onto the response cookies. That page
  // is a Server Component calling lib/api/orders-client.ts and
  // lib/auth0-myaccount.ts functions during render, all of which end up
  // calling auth0.getAccessToken() with no req/res — the SDK's app-router
  // fallback for that case tries `cookies()` directly, which Server
  // Components can't write to, so any refresh it triggers is silently
  // dropped ("Failed to persist the updated token set..."). The NEXT
  // request then reads a stale, already-rotated refresh token from the
  // session store. Pre-refreshing here, with a real NextResponse to write
  // to, means the Server Component's later getAccessToken() calls almost
  // always hit an already-fresh cache entry per (audience, scope) and never
  // need to refresh (and silently fail to persist) themselves.
  //
  // Separate calls, not one merged one: the SDK caches access tokens
  // per exact (audience, scope) pair, and the page's call sites
  // (orders-client, listAuthenticationMethods, listConnections/
  // listConnectedAccounts, getProfile, listConsents) each request a
  // different one of these.
  //
  // Scoped to the (store) account section only — the one place this
  // matters today — rather than every request, to avoid extra Auth0 round
  // trips on routes that never read the session's tokens at all.
  if (response && request.nextUrl.pathname.startsWith("/account")) {
    const myAccountAudience = getMyAccountAudience()
    await Promise.allSettled([
      auth0.getAccessToken(request, response, { audience: ORDERS_AUDIENCE || undefined }),
      auth0.getAccessToken(request, response, { audience: myAccountAudience, scope: AUTH_METHODS_SCOPES }),
      auth0.getAccessToken(request, response, { audience: myAccountAudience, scope: CA_SCOPES }),
      auth0.getAccessToken(request, response, { audience: myAccountAudience, scope: PROFILE_SCOPES }),
      auth0.getAccessToken(request, response, { audience: myAccountAudience, scope: CONSENTS_SCOPES }),
    ])
    // Best-effort warm-up — allSettled so one failing audience (no session,
    // token revoked, My Account API not activated, ...) doesn't stop the
    // others from warming. Any that still fail just leave the page's own
    // call to surface the real error, same as before this change.
  }

  return response
}

export const config = {
  matcher: [
    /*
     * Match all request paths except for:
     * - _next/static (static files)
     * - _next/image (image optimization files)
     * - favicon.ico, sitemap.xml, robots.txt (metadata files)
     * - api/mcp (MCP server has its own auth)
     * - api/ucp (UCP server has its own Bearer JWT auth)
     * - api/ucp-demo, ucp-demo (simulated external UCP agent — no storefront cookie)
     * - api/products, api/orders (public API)
     * - api/kiosk (device-flow endpoints — kiosk has no session yet by design)
     * - kiosk (the kiosk screen itself — no login gate; see app/kiosk/page.tsx)
     * - auth (handled by app/auth/[auth0]/route.ts in Node.js runtime)
     *
     * .well-known is NOT excluded: the Poppy SDK option (lib/auth0.ts) needs
     * the middleware to see /.well-known/poppy.json and
     * /.well-known/oauth-protected-resource so it can serve them itself.
     * Everything else under .well-known (e.g. assetlinks.json) still falls
     * through the SDK's middleware unauthenticated, same as before.
     */
    "/((?!_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt|api/mcp|api/ucp|api/ucp-demo|ucp-demo|api/products|api/orders|api/agent|api/kiosk|kiosk|auth).*)",
  ],
}
