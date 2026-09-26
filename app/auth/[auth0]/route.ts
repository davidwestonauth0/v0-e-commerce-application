import { NextRequest, NextResponse } from "next/server"
import { auth0 } from "@/lib/auth0"
import { LOCALE_COOKIE, isSupportedLocale, resolveLocaleFromAcceptLanguage } from "@/lib/i18n"
import { AGENT_MCP_ACCESS_COOKIE } from "@/lib/agent/mcp-client"

// Injects a fresh correlation_id into /auth/login requests that don't already
// carry one, so every Auth0 redirect is traceable in tenant logs via
// log.references.correlation_id and in Actions via event.transaction.correlation_id.
//
// buildAddressStepUpUrl (lib/checkout/prefill.ts) sets skip_correlation_id to
// opt the address step-up journey out of this entirely — stripped here so it
// never reaches Auth0 as a stray query param.
function withCorrelationId(request: NextRequest): NextRequest {
  if (request.nextUrl.pathname !== "/auth/login") return request
  if (request.nextUrl.searchParams.has("skip_correlation_id")) {
    const url = request.nextUrl.clone()
    url.searchParams.delete("skip_correlation_id")
    return new NextRequest(url, request)
  }
  if (request.nextUrl.searchParams.has("correlation_id")) return request
  const url = request.nextUrl.clone()
  url.searchParams.set("correlation_id", crypto.randomUUID())
  return new NextRequest(url, request)
}

// Injects ui_locales into /auth/login requests that don't already carry one,
// so the Universal Login page renders in the visitor's chosen language.
// Prefers the NEXT_LOCALE cookie set by the site's language picker, falling
// back to the browser's Accept-Language header for visitors who haven't
// picked a language yet.
function withUiLocales(request: NextRequest): NextRequest {
  if (request.nextUrl.pathname !== "/auth/login") return request
  if (request.nextUrl.searchParams.has("ui_locales")) return request
  const cookieLocale = request.cookies.get(LOCALE_COOKIE)?.value
  const locale = isSupportedLocale(cookieLocale)
    ? cookieLocale
    : resolveLocaleFromAcceptLanguage(request.headers.get("accept-language"))
  const url = request.nextUrl.clone()
  url.searchParams.set("ui_locales", locale)
  return new NextRequest(url, request)
}

// Auth routes run in Node.js (not Edge Runtime) so OIDC discovery can make
// outbound HTTPS requests. The Edge Runtime used by proxy.ts gets ECONNRESET
// from login.maison.westondemos.co.uk due to how undici is configured in the
// Turbopack dev sandbox.

// The agent bridge cookie (lib/agent/mcp-client.ts) isn't part of the Auth0
// SDK's own session state, so its logout doesn't clear it — without this the
// cookie would outlive the session that produced it, and the next sign-in
// (as the same or a different user) could reuse a stale, since-invalid sub.
function clearAgentBridgeCookie(request: NextRequest, response: NextResponse): NextResponse {
  if (request.nextUrl.pathname === "/auth/logout") {
    response.cookies.set(AGENT_MCP_ACCESS_COOKIE, "", { path: "/", maxAge: 0 })
  }
  return response
}

export async function GET(request: NextRequest) {
  if (!auth0) {
    return new NextResponse("Auth0 is not configured.", { status: 503 })
  }

  // Mirror the error-forwarding logic from proxy.ts: when Auth0 redirects back
  // to /auth/callback with ?error=..., forward all params to /auth/error so
  // the page can render them, instead of surfacing a generic SDK 500.
  if (
    request.nextUrl.pathname === "/auth/callback" &&
    request.nextUrl.searchParams.has("error")
  ) {
    const errorUrl = new URL("/auth/error", request.nextUrl.origin)
    request.nextUrl.searchParams.forEach((value, key) => {
      if (key === "state") return
      errorUrl.searchParams.set(key, value)
    })
    return NextResponse.redirect(errorUrl)
  }

  const response = await auth0.middleware(withUiLocales(withCorrelationId(request)))
  return clearAgentBridgeCookie(request, response)
}

export async function POST(request: NextRequest) {
  if (!auth0) {
    return new NextResponse("Auth0 is not configured.", { status: 503 })
  }
  const response = await auth0.middleware(withUiLocales(withCorrelationId(request)))
  return clearAgentBridgeCookie(request, response)
}
