import { NextRequest, NextResponse } from "next/server"
import { hkdf } from "@panva/hkdf"
import * as jose from "jose"
import { getDomain, ORDERS_AUDIENCE } from "@/lib/auth0"

// Server-side anonymous session management, replacing the old browser-side
// direct-to-Auth0 calls in lib/anon-session-client.ts. The SDK's native
// anonymous session mechanism (anonymousSession: { enabled: true } in
// lib/auth0.ts) handles all transfer-token minting automatically — this
// route's only job is to create and update sessions with metadata so that
// the right personalization data is there when the SDK auto-mints at login.
//
// Cookie format matches @auth0/nextjs-auth0's own cookie utils exactly:
//   key = hkdf("sha256", AUTH0_SECRET, "", "JWE CEK", 32)
//   payload = EncryptJWT(A256GCM/dir).encrypt(key)
// This lets the SDK's readAnonymousCookie() decrypt our cookie, and lets us
// decrypt the SDK's cookie to read/update metadata without needing to
// re-create the session on every update.

const COOKIE_NAME = "auth0_anon"
const COOKIE_MAX_AGE_SECONDS = 86400 // 24h — matches Auth0's session_expires_in
const ANON_SESSION_SCOPE = "orders:read orders:write"

// ── Cookie crypto ─────────────────────────────────────────────────────────

async function deriveKey(): Promise<Uint8Array> {
  const secret = process.env.AUTH0_SECRET || "a-long-secret-value-for-development-only"
  return hkdf("sha256", secret, "", "JWE CEK", 32)
}

interface AnonCookiePayload {
  session_token: string
  access_token: string
  expires_at: number
  metadata?: Record<string, string>
}

async function readAnonCookie(request: NextRequest): Promise<AnonCookiePayload | null> {
  const value = request.cookies.get(COOKIE_NAME)?.value
  if (!value) return null
  try {
    const key = await deriveKey()
    const { payload } = await jose.jwtDecrypt(value, key, { clockTolerance: 15 })
    return payload as unknown as AnonCookiePayload
  } catch {
    return null
  }
}

function setCookieOnResponse(response: NextResponse, encryptedValue: string): void {
  response.cookies.set(COOKIE_NAME, encryptedValue, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: COOKIE_MAX_AGE_SECONDS,
    path: "/",
  })
}

async function writeAnonCookie(response: NextResponse, payload: AnonCookiePayload): Promise<void> {
  const key = await deriveKey()
  const epoch = Math.floor(Date.now() / 1000)
  const encrypted = await new jose.EncryptJWT(payload as unknown as jose.JWTPayload)
    .setProtectedHeader({ enc: "A256GCM", alg: "dir" })
    .setExpirationTime(epoch + COOKIE_MAX_AGE_SECONDS)
    .encrypt(key)
  setCookieOnResponse(response, encrypted)
}

// ── Auth0 /anonymous/token calls ──────────────────────────────────────────

async function anonTokenRequest(body: Record<string, unknown>): Promise<Response> {
  const domain = getDomain()
  // Use the dedicated public application configured for Anonymous Sessions —
  // the main confidential client (AUTH0_CLIENT_ID) may not have this feature
  // enabled yet. The dedicated client is public (no secret), same as the
  // original hand-rolled browser-side approach.
  const clientId = process.env.NEXT_PUBLIC_AUTH0_ANONYMOUS_CLIENT_ID ?? process.env.AUTH0_CLIENT_ID ?? ""
  return fetch(`https://${domain}/anonymous/token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ client_id: clientId, ...body }),
  })
}

type AnonTokenResponse = {
  access_token: string
  session_token?: string
  expires_in: number
  metadata?: Record<string, string>
}

// ── Route handlers ────────────────────────────────────────────────────────

// GET — read the current anonymous session (without creating one).
// Returns 204 if none exists; used by the debug widget.
export async function GET(request: NextRequest) {
  const existing = await readAnonCookie(request)
  if (!existing) return new NextResponse(null, { status: 204 })
  return NextResponse.json({
    accessToken: existing.access_token,
    expiresAt: existing.expires_at,
    metadata: existing.metadata ?? null,
  })
}

// POST { metadata?: Record<string, string> }
// Creates a new anonymous session if none exists, or updates metadata on the
// existing one. The two paths use the same Auth0 endpoint, just with or
// without a session_token in the body — Auth0 distinguishes create vs update
// by the presence of session_token.
export async function POST(request: NextRequest) {
  const body = await request.json().catch(() => ({})) as { metadata?: Record<string, string> }
  const patch = body.metadata ?? {}

  const existing = await readAnonCookie(request)

  if (existing?.session_token) {
    // UPDATE path — merge metadata and send update request to Auth0
    const merged = { ...(existing.metadata ?? {}), ...patch }
    const shouldUpdate = Object.keys(patch).length > 0

    if (shouldUpdate) {
      const tokenRes = await anonTokenRequest({
        session_token: existing.session_token,
        audience: ORDERS_AUDIENCE || undefined,
        scope: ANON_SESSION_SCOPE,
        metadata: merged,
      })
      if (tokenRes.ok) {
        const data = await tokenRes.json() as AnonTokenResponse
        const updated: AnonCookiePayload = {
          session_token: data.session_token ?? existing.session_token,
          access_token: data.access_token ?? existing.access_token,
          expires_at: Math.floor(Date.now() / 1000) + (data.expires_in ?? COOKIE_MAX_AGE_SECONDS),
          metadata: data.metadata ?? merged,
        }
        const response = NextResponse.json({ metadata: updated.metadata })
        await writeAnonCookie(response, updated)
        return response
      }
      // Update failed — return existing session unchanged (best-effort metadata update)
    }
    return NextResponse.json({ metadata: existing.metadata ?? {} })
  }

  // CREATE path — no existing session
  const metadata = Object.keys(patch).length > 0 ? patch : undefined
  const tokenRes = await anonTokenRequest({
    audience: ORDERS_AUDIENCE || undefined,
    scope: ANON_SESSION_SCOPE,
    ...(metadata ? { metadata } : {}),
  })

  if (!tokenRes.ok) {
    const err = await tokenRes.json().catch(() => ({})) as { error?: string }
    return NextResponse.json(
      { error: err.error ?? `Anonymous session creation failed (${tokenRes.status})` },
      { status: tokenRes.status },
    )
  }

  const data = await tokenRes.json() as AnonTokenResponse
  const payload: AnonCookiePayload = {
    session_token: data.session_token!,
    access_token: data.access_token,
    expires_at: Math.floor(Date.now() / 1000) + (data.expires_in ?? COOKIE_MAX_AGE_SECONDS),
    metadata: data.metadata ?? metadata,
  }

  const response = NextResponse.json({ metadata: payload.metadata ?? null })
  await writeAnonCookie(response, payload)
  return response
}
