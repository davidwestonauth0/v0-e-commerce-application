import "server-only"
import { EncryptJWT, jwtDecrypt } from "jose"
import { createHash } from "crypto"

// Holds the refresh_token obtained from verifying a checkout email-OTP code,
// between that verification and the order being placed — bridging into a
// real session immediately (as the account-page/post-checkout OTP flows do)
// would mint a session_transfer_token before the user has finished checking
// out. A refresh token is materially more sensitive than this repo's other
// cookies (e.g. guest_sid, a plain opaque UUID), so this is encrypted rather
// than following that plaintext precedent.
export const PENDING_AUTH_COOKIE = "checkout_otp_session"
export const PENDING_AUTH_MAX_AGE_SECONDS = 900

interface PendingAuthPayload {
  refreshToken: string
  authSub: string | null
}

function getKey(): Uint8Array {
  const secret = process.env.AUTH0_SECRET || "a-long-secret-value-for-development-only"
  // A256GCM requires a 32-byte key; AUTH0_SECRET has no guaranteed length.
  return createHash("sha256").update(secret).digest()
}

export async function encodePendingAuth(payload: PendingAuthPayload): Promise<string> {
  // authSub, not JWT's reserved "sub" claim — jose types that as string | undefined, which
  // doesn't accept this payload's null.
  return new EncryptJWT({ refreshToken: payload.refreshToken, authSub: payload.authSub })
    .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setIssuedAt()
    .setExpirationTime(`${PENDING_AUTH_MAX_AGE_SECONDS}s`)
    .encrypt(getKey())
}

export async function decodePendingAuth(token: string): Promise<PendingAuthPayload | null> {
  try {
    const { payload } = await jwtDecrypt(token, getKey())
    if (typeof payload.refreshToken !== "string") return null
    return {
      refreshToken: payload.refreshToken,
      authSub: typeof payload.authSub === "string" ? payload.authSub : null,
    }
  } catch {
    return null
  }
}
