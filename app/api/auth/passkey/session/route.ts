import { type NextRequest } from "next/server"
import { auth0 } from "@/lib/auth0"

async function sha256Base64Url(value: string): Promise<string> {
  const data = new TextEncoder().encode(value)
  const digest = await crypto.subtle.digest("SHA-256", data)
  let binary = ""
  for (const b of new Uint8Array(digest)) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

// Native-to-web SSO bridge. Called after passkey registration completes.
// Presents the session_transfer_token to Auth0's authorization endpoint so
// it can issue an authorization code that nextjs-auth0 exchanges for a full
// web session — no second passkey gesture required.
export async function GET(request: NextRequest) {
  if (!auth0) {
    return new Response("Auth0 not configured", { status: 503 })
  }

  const { searchParams } = new URL(request.url)
  const stt = searchParams.get("stt")
  const cv = searchParams.get("cv")
  const returnTo = searchParams.get("returnTo") ?? "/api/auth/claim-guest-order"

  // Fallback path: id_token_hint + prompt=none (used when session transfer
  // grant is unavailable on the tenant).
  const idTokenHint = searchParams.get("id_token_hint")
  const prompt = searchParams.get("prompt")

  // Minted browser-side (lib/anon-session-client.ts's
  // mintAnonymousTransferToken()) just before this route was linked to —
  // this is the only point in the checkout passkey/OTP signup flow that
  // actually calls /authorize, so it's the only point that CAN attach this.
  // Forwarded as-is to Auth0; links the guest's cart/browsing-interest
  // metadata onto the new account via event.anonymous_session in
  // post-login-anonymous-session.js.
  const anonTransferToken = searchParams.get("anon_transfer_token")

  // Use the guest session ID threaded through returnTo as the correlation ID
  // so the full guest-checkout → passkey → claim transaction is traceable in
  // Auth0 tenant logs via log.references.correlation_id.
  const returnToUrl = new URL(returnTo, "http://x")
  const correlationId = returnToUrl.searchParams.get("sid") ?? crypto.randomUUID()

  if (idTokenHint) {
    const params: Record<string, string> = { prompt: prompt ?? "none", correlation_id: correlationId }
    if (idTokenHint) params.id_token_hint = idTokenHint
    if (anonTransferToken) params.anon_transfer_token = anonTransferToken
    return auth0.startInteractiveLogin({
      authorizationParameters: params,
      returnTo,
    })
  }

  if (!stt || !cv) {
    return new Response("Missing stt or cv", { status: 400 })
  }

  const codeChallenge = await sha256Base64Url(cv)

  const authorizationParameters: Record<string, string> = {
    session_transfer_token: stt,
    code_challenge: codeChallenge,
    code_challenge_method: "S256",
    correlation_id: correlationId,
    ...(anonTransferToken ? { anon_transfer_token: anonTransferToken } : {}),
  }

  // Temporary diagnostic — remove once the anon_transfer_token investigation
  // concludes. Shows exactly what this route constructed BEFORE handing off
  // to auth0.startInteractiveLogin(), to isolate whether a disappearance
  // happens in our own code or inside the SDK call.
  if (searchParams.has("__debug_echo")) {
    return new Response(
      JSON.stringify({
        anonTransferTokenRaw: anonTransferToken,
        authorizationParameters,
      }),
      { headers: { "Content-Type": "application/json" } },
    )
  }

  // Temporary diagnostic #2 — bypasses the SDK entirely: builds a plain
  // redirect Response ourselves to check whether a Location header
  // containing "anon_transfer_token" is mishandled regardless of what
  // produces it (ruling the SDK in or out).
  if (searchParams.has("__debug_redirect")) {
    const testUrl = new URL("https://example.com/test")
    Object.entries(authorizationParameters).forEach(([k, v]) => testUrl.searchParams.set(k, v))
    return new Response(null, { status: 307, headers: { Location: testUrl.toString() } })
  }

  // Temporary diagnostic #3 — actually calls the real SDK function, but
  // instead of serving its Response as our own route's redirect, reads
  // the Location header IT produced and reports it as JSON. Isolates
  // whether startInteractiveLogin's own output is already missing the
  // param internally, vs. something mangling an otherwise-correct
  // Response when Next.js/Vercel actually serves it.
  if (searchParams.has("__debug_sdk")) {
    const sdkResponse = await auth0.startInteractiveLogin({ authorizationParameters, returnTo })
    let sdkVersion: string | null = null
    try {
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const fs = require("fs")
      // eslint-disable-next-line @typescript-eslint/no-var-requires
      const path = require("path")
      const pkgPath = path.join(process.cwd(), "node_modules", "@auth0", "nextjs-auth0", "package.json")
      sdkVersion = JSON.parse(fs.readFileSync(pkgPath, "utf8")).version
    } catch (err) {
      sdkVersion = `error: ${err instanceof Error ? err.message : String(err)}`
    }
    return new Response(
      JSON.stringify({
        sdkVersion,
        sdkResponseLocation: sdkResponse instanceof Response ? sdkResponse.headers.get("location") : null,
        sdkResponseType: typeof sdkResponse,
        isResponse: sdkResponse instanceof Response,
      }),
      { headers: { "Content-Type": "application/json" } },
    )
  }

  return auth0.startInteractiveLogin({
    authorizationParameters,
    returnTo,
  })
}
