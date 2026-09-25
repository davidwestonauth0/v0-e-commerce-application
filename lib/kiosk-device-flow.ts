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

  return res.json() as Promise<DeviceFlowStart>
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
