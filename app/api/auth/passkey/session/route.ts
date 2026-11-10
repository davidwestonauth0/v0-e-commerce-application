import { type NextRequest } from "next/server"
import { auth0 } from "@/lib/auth0"

async function sha256Base64Url(value: string): Promise<string> {
  const data = new TextEncoder().encode(value)
  const digest = await crypto.subtle.digest("SHA-256", data)
  let binary = ""
  for (const b of new Uint8Array(digest)) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

// Native-to-web SSO bridge. Called after passkey registration or OTP
// verification completes. Presents the session_transfer_token to Auth0's
// authorization endpoint so it can issue an authorization code that
// nextjs-auth0 exchanges for a full web session — no second passkey gesture
// required. The auth0_anon cookie is automatically picked up and used by
// startInteractiveLogin to mint and attach anon_transfer_token (SDK native
// anonymous session, lib/auth0.ts anonymousSession.enabled).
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

  const returnToUrl = new URL(returnTo, "http://x")
  const correlationId = returnToUrl.searchParams.get("sid") ?? crypto.randomUUID()

  if (idTokenHint) {
    const params: Record<string, string> = { prompt: prompt ?? "none", correlation_id: correlationId }
    if (idTokenHint) params.id_token_hint = idTokenHint
    return auth0.startInteractiveLogin({
      authorizationParameters: params,
      returnTo,
    })
  }

  if (!stt || !cv) {
    return new Response("Missing stt or cv", { status: 400 })
  }

  const codeChallenge = await sha256Base64Url(cv)

  return auth0.startInteractiveLogin({
    authorizationParameters: {
      session_transfer_token: stt,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
      correlation_id: correlationId,
    },
    returnTo,
  })
}
