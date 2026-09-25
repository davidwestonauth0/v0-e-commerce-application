import { NextResponse } from "next/server"
import { startDeviceFlow } from "@/lib/kiosk-device-flow"

// Deliberately unauthenticated — the kiosk has no identity yet at this
// point, that's the entire premise of the device flow. Excluded from the
// Auth0 proxy matcher the same way api/orders/api/agent are (see proxy.ts).
export async function POST() {
  try {
    const flow = await startDeviceFlow()
    return NextResponse.json({ data: flow })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : "Could not start device flow" },
      { status: 500 },
    )
  }
}
