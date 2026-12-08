import "server-only"
import { getDomain, ORDERS_AUDIENCE } from "@/lib/auth0"

// OAuth 2.0 Device Authorization Grant (RFC 8628) — for the in-store return
// kiosk (app/kiosk). A kiosk has no keyboard/browser of its own worth
// trusting, so it never handles credentials directly: it shows a QR code
// pointing at Auth0's own hosted device-activation page
// (verification_uri_complete) and polls /oauth/token in the background until
// a customer's phone confirms it.
//
// This requires a dedicated Auth0 application configured as Native with
// "Device Code" enabled under Grant Types (dashboard/tenant config, not app
// code) — device flow is not available on confidential/Regular Web
// Applications. Set KIOSK_CLIENT_ID (and KIOSK_CLIENT_SECRET only if that
// application isn't left as "Token Endpoint Auth Method: None", which is
// the documented requirement for device flow).
const KIOSK_CLIENT_ID = process.env.KIOSK_CLIENT_ID || process.env.AUTH0_CLIENT_ID || ""

export interface DeviceFlowStart {
  device_code: string
  user_code: string
  verification_uri: string
  verification_uri_complete: string
  expires_in: number
  interval: number
  // Storefront "Smart Link" — https://{APP_BASE_URL}/kiosk/activate?user_code=...
  // — shown in the kiosk's QR code instead of verification_uri_complete
  // directly, so scanning it with the phone's DEFAULT camera (not just this
  // app's in-app scanner) auto-opens the Maison Android app via its
  // registered App Link (see app/kiosk/activate/route.ts for the browser
  // fallback when the app isn't installed, and public/.well-known/
  // assetlinks.json for the Android-side verification). Falls back to
  // verification_uri_complete itself if APP_BASE_URL isn't configured,
  // rather than producing a broken link.
  qr_uri: string
}

export async function startDeviceFlow(): Promise<DeviceFlowStart> {
  const domain = getDomain()
  if (!domain) throw new Error("Auth0 domain is not configured")
  if (!KIOSK_CLIENT_ID) throw new Error("KIOSK_CLIENT_ID is not configured")

  const params = new URLSearchParams({
    client_id: KIOSK_CLIENT_ID,
    scope: "openid profile email offline_access orders:read",
    audience: ORDERS_AUDIENCE || "",
  })

  const res = await fetch(`https://${domain}/oauth/device/code`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  })

  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as {
      error?: string
      error_description?: string
    }
    throw new Error(
      err.error_description ?? err.error ?? `Device code request failed (${res.status})`,
    )
  }

  const flow = (await res.json()) as Omit<DeviceFlowStart, "qr_uri">
  const appBaseUrl = process.env.APP_BASE_URL
  const qrUri = appBaseUrl
    ? `${appBaseUrl.replace(/\/$/, "")}/kiosk/activate?user_code=${encodeURIComponent(flow.user_code)}`
    : flow.verification_uri_complete
  return { ...flow, qr_uri: qrUri }
}

export type DeviceFlowPollResult =
  | { status: "pending" }
  | { status: "slow_down" }
  | { status: "expired" }
  | { status: "denied"; reason: string }
  | { status: "complete"; accessToken: string; idToken?: string; tokenType: string }

// One POST /oauth/token attempt per call — the client (KioskApp) owns the
// polling loop/interval, same division of responsibility as
// lib/mcp/ciba.ts's pollCibaRequest vs. waitForCibaApproval.
export async function pollDeviceFlow(deviceCode: string): Promise<DeviceFlowPollResult> {
  const domain = getDomain()
  if (!domain) throw new Error("Auth0 domain is not configured")
  if (!KIOSK_CLIENT_ID) throw new Error("KIOSK_CLIENT_ID is not configured")

  const params = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:device_code",
    device_code: deviceCode,
    client_id: KIOSK_CLIENT_ID,
  })

  const res = await fetch(`https://${domain}/oauth/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params.toString(),
  })

  if (res.ok) {
    const body = (await res.json()) as {
      access_token: string
      id_token?: string
      token_type: string
    }
    return {
      status: "complete",
      accessToken: body.access_token,
      idToken: body.id_token,
      tokenType: body.token_type,
    }
  }

  const err = (await res.json().catch(() => ({ error: "unknown" }))) as {
    error?: string
    error_description?: string
  }

  if (err.error === "authorization_pending") return { status: "pending" }
  if (err.error === "slow_down") return { status: "slow_down" }
  if (err.error === "expired_token") return { status: "expired" }
  if (err.error === "access_denied") {
    return { status: "denied", reason: err.error_description ?? "Login was declined" }
  }

  throw new Error(err.error_description ?? err.error ?? `Device code poll failed (${res.status})`)
}
