import { NextRequest, NextResponse } from "next/server"
import { cookies } from "next/headers"
import { completePasskeyRegistration } from "@/lib/mcp/signup"
import { getDomain } from "@/lib/auth0"

async function sha256Base64Url(value: string): Promise<string> {
  const data = new TextEncoder().encode(value)
  const digest = await crypto.subtle.digest("SHA-256", data)
  let binary = ""
  for (const b of new Uint8Array(digest)) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

function generateCodeVerifier(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32))
  let binary = ""
  for (const b of bytes) binary += String.fromCharCode(b)
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
}

export async function POST(request: NextRequest) {
  let body: { auth_session?: string; authn_response?: unknown; return_to?: string }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  if (!body.auth_session || !body.authn_response) {
    return NextResponse.json({ error: "auth_session and authn_response are required" }, { status: 400 })
  }

  console.log("[passkey/complete] auth_session present:", Boolean(body.auth_session), "authn_response type:", typeof body.authn_response)

  try {
    // Complete passkey registration with offline_access so we get a refresh
    // token, which is needed for the session transfer grant.
    const tokens = await completePasskeyRegistration({
      authSession: body.auth_session,
      authnResponse: body.authn_response,
      scope: "openid profile email offline_access",
    })
    console.log("[passkey/complete] registration ok, token types:", { access: Boolean(tokens.access_token), refresh: Boolean(tokens.refresh_token), id: Boolean(tokens.id_token) })

    // Thread the guest session ID through the Auth0 redirect as a correlation
    // ID so claim-guest-order can use it without relying solely on the cookie.
    const jar = await cookies()
    const guestSid = jar.get("guest_sid")?.value
    const claimUrl = guestSid
      ? `/api/auth/claim-guest-order?sid=${guestSid}`
      : "/api/auth/claim-guest-order"

    if (!tokens.refresh_token) {
      // Fallback: no refresh token — redirect via login_hint instead
      const returnTo = body.return_to ?? claimUrl
      const params = new URLSearchParams({
        returnTo,
        ...(tokens.id_token ? { id_token_hint: tokens.id_token } : {}),
        prompt: "none",
      })
      return NextResponse.json({
        redirect_url: `/api/auth/passkey/session?${params.toString()}`,
      })
    }

    // Exchange the refresh token for a session transfer token using PKCE so
    // Auth0 can establish a web session without a second passkey gesture.
    const codeVerifier = generateCodeVerifier()
    const codeChallenge = await sha256Base64Url(codeVerifier)
    const domain = getDomain()

    const sttRes = await fetch(`https://${domain}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant_type: "urn:auth0:params:oauth:grant-type:session-transfer",
        client_id: process.env.AUTH0_CLIENT_ID ?? "",
        client_secret: process.env.AUTH0_CLIENT_SECRET ?? "",
        refresh_token: tokens.refresh_token,
        code_challenge: codeChallenge,
        code_challenge_method: "S256",
      }),
    })

    if (!sttRes.ok) {
      const err = (await sttRes.json().catch(() => ({}))) as { error?: string; error_description?: string }
      console.warn("[passkey/complete] session transfer grant failed:", err)
      // Graceful fallback: redirect via prompt=none with id_token_hint
      const returnTo = body.return_to ?? claimUrl
      const params = new URLSearchParams({ returnTo, prompt: "none" })
      if (tokens.id_token) params.set("id_token_hint", tokens.id_token)
      return NextResponse.json({
        redirect_url: `/api/auth/passkey/session?${params.toString()}`,
      })
    }

    const sttBody = (await sttRes.json()) as { session_transfer_token?: string }
    const sessionTransferToken = sttBody.session_transfer_token

    if (!sessionTransferToken) {
      return NextResponse.json({ error: "No session_transfer_token in response" }, { status: 500 })
    }

    const returnTo = body.return_to ?? claimUrl
    const params = new URLSearchParams({
      stt: sessionTransferToken,
      cv: codeVerifier,
      returnTo,
    })
    return NextResponse.json({ redirect_url: `/api/auth/passkey/session?${params.toString()}` })
  } catch (err) {
    const message = err instanceof Error ? err.message : "Failed to complete passkey registration"
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
