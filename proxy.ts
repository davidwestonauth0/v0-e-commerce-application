import { NextResponse, type NextRequest } from "next/server"
import { auth0 } from "@/lib/auth0"

export async function proxy(request: NextRequest) {
  // When Auth0 sends the user back to /auth/callback with an error (e.g. the
  // IdP could not authenticate them, or a rule/action denied access), forward
  // all of the query params Auth0 supplied to our /auth/error page so it can
  // render them. The SDK's default callback handler would otherwise return a
  // generic 500 with just the error message.
  if (
    request.nextUrl.pathname === "/auth/callback" &&
    request.nextUrl.searchParams.has("error")
  ) {
    const errorUrl = new URL("/auth/error", request.nextUrl.origin)
    request.nextUrl.searchParams.forEach((value, key) => {
      // OAuth `state` is meaningless to the user-facing error page.
      if (key === "state") return
      errorUrl.searchParams.set(key, value)
    })
    return NextResponse.redirect(errorUrl)
  }

  // If Auth0 is not configured, just continue without authentication
  if (!auth0) {
    return
  }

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
     */
    "/((?!_next/static|_next/image|favicon.ico|sitemap.xml|robots.txt|api/mcp|api/products|api/orders|api/agent|\\.well-known).*)"
  ]
}
