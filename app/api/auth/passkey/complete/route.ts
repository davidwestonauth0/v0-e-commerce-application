import { NextRequest, NextResponse } from "next/server"
import { cookies } from "next/headers"
import { decodeJwt } from "jose"
import {
  completePasskeyRegistration,
  PasskeyVerificationRetryableError,
  PasskeyMfaRequiredError,
  type PasskeyVerificationIdentifier,
} from "@/lib/mcp/signup"
import { bridgeRefreshTokenToSessionUrl, SessionBridgeError } from "@/lib/auth0-session-bridge"
import { syncGuestProfileToAuth0 } from "@/lib/guest-orders"

export async function POST(request: NextRequest) {
  let body: {
    auth_session?: string
    authn_response?: unknown
    return_to?: string
    verification?: Partial<Record<PasskeyVerificationIdentifier, string>>
  }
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
      verification: body.verification,
    })
    console.log("[passkey/complete] registration ok, token types:", { access: Boolean(tokens.access_token), refresh: Boolean(tokens.refresh_token), id: Boolean(tokens.id_token) })

    // Thread the guest session ID through the Auth0 redirect as a correlation
    // ID so claim-guest-order can use it without relying solely on the cookie.
    const jar = await cookies()
    const guestSid = jar.get("guest_sid")?.value
    const claimUrl = guestSid
      ? `/api/auth/claim-guest-order?sid=${guestSid}`
      : "/api/auth/claim-guest-order"

    // Sync the guest's name/address onto the new Auth0 profile BEFORE the
    // session-transfer redirect — not after, in claim-guest-order — so the
    // token minted by that redirect already reflects it. No email-verified
    // call here: passkey registration never proves email ownership.
    if (guestSid && tokens.id_token) {
      try {
        const claims = decodeJwt(tokens.id_token) as { sub?: string }
        if (claims.sub) await syncGuestProfileToAuth0(guestSid, claims.sub)
      } catch (err) {
        console.error("[passkey/complete] failed to sync profile to Auth0:", err)
      }
    }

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
    const returnTo = body.return_to ?? claimUrl
    try {
      const redirect_url = await bridgeRefreshTokenToSessionUrl(tokens.refresh_token, returnTo)
      return NextResponse.json({ redirect_url })
    } catch (err) {
      if (!(err instanceof SessionBridgeError)) throw err
      console.warn("[passkey/complete] session transfer grant failed:", err.message)
      // Graceful fallback: redirect via prompt=none with id_token_hint
      const params = new URLSearchParams({ returnTo, prompt: "none" })
      if (tokens.id_token) params.set("id_token_hint", tokens.id_token)
      return NextResponse.json({
        redirect_url: `/api/auth/passkey/session?${params.toString()}`,
      })
    }
  } catch (err) {
    // Retryable: the codes were wrong but the session (and the passkey the
    // browser already created) is still good — the client must retry with
    // the SAME authn_response and only the corrected codes, not restart.
    if (err instanceof PasskeyVerificationRetryableError) {
      return NextResponse.json(
        {
          error: err.message,
          auth_session: err.authSession,
          verification_required: err.verificationRequired,
        },
        { status: 400 },
      )
    }
    // The codes were accepted; a separate MFA step-up is needed. Distinct
    // from the retryable case above — nothing about the passkey/codes needs
    // re-entering, so the client shouldn't show a "wrong code" UI for this.
    if (err instanceof PasskeyMfaRequiredError) {
      return NextResponse.json(
        { error: err.message, mfa_required: true, mfa_token: err.mfaToken },
        { status: 403 },
      )
    }
    const message = err instanceof Error ? err.message : "Failed to complete passkey registration"
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
