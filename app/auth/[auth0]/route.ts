import { NextRequest, NextResponse } from "next/server"
import { auth0 } from "@/lib/auth0"

// Injects a fresh correlation_id into /auth/login requests that don't already
// carry one, so every Auth0 redirect is traceable in tenant logs via
// log.references.correlation_id and in Actions via event.transaction.correlation_id.
function withCorrelationId(request: NextRequest): NextRequest {
  if (request.nextUrl.pathname !== "/auth/login") return request
  if (request.nextUrl.searchParams.has("correlation_id")) return request
  const url = request.nextUrl.clone()
  url.searchParams.set("correlation_id", crypto.randomUUID())
  return new NextRequest(url, request)
}

// Auth routes run in Node.js (not Edge Runtime) so OIDC discovery can make
// outbound HTTPS requests. The Edge Runtime used by proxy.ts gets ECONNRESET
// from login.maison.westondemos.co.uk due to how undici is configured in the
// Turbopack dev sandbox.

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

  return auth0.middleware(withCorrelationId(request))
}

export async function POST(request: NextRequest) {
  if (!auth0) {
    return new NextResponse("Auth0 is not configured.", { status: 503 })
  }
  return auth0.middleware(withCorrelationId(request))
}
