import { NextResponse } from "next/server"
import { pollDeviceFlow } from "@/lib/kiosk-device-flow"

// One poll attempt per call — KioskApp owns the interval/backoff loop.
// The access token is returned to the browser here deliberately: this route
// only ever runs on the kiosk device itself (no login, no cookies, nothing
// to steal from), and the token never touches localStorage/sessionStorage
// client-side — see components/kiosk/kiosk-app.tsx.
export async function POST(request: Request) {
  const body = (await request.json().catch(() => ({}))) as { device_code?: string }
  if (!body.device_code) {
    return NextResponse.json({ error: "device_code is required" }, { status: 400 })
  }

  try {
    const result = await pollDeviceFlow(body.device_code)
    return NextResponse.json({ data: result })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Device flow poll failed" },
      { status: 500 },
    )
  }
}
