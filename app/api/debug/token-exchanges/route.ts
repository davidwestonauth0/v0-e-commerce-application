import { NextResponse } from "next/server"
import { getRecentTokenExchanges } from "@/lib/debug-token-log"

// Backs AuthenticatedSessionDebug's OBO section — read-only, never triggers
// a fresh exchange. See lib/debug-token-log.ts for what's recorded and why.
const SHOW_DEBUG_WIDGETS = process.env.NEXT_PUBLIC_SHOW_DEBUG_WIDGETS !== "false"

export async function GET() {
  if (!SHOW_DEBUG_WIDGETS) {
    return NextResponse.json({ error: "Debug widgets are disabled" }, { status: 404 })
  }
  return NextResponse.json({ entries: getRecentTokenExchanges() })
}
