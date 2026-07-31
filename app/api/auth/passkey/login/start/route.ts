import { NextResponse } from "next/server"
import { startPasskeyLogin, PasskeyLoginError } from "@/lib/auth0-passkey-login"

export async function POST() {
  try {
    const challenge = await startPasskeyLogin()
    return NextResponse.json({
      data: {
        auth_session: challenge.authSession,
        authn_params_public_key: challenge.authnParamsPublicKey,
      },
    })
  } catch (err) {
    const status = err instanceof PasskeyLoginError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Failed to start passkey login"
    return NextResponse.json({ error: message }, { status })
  }
}
