import { NextRequest, NextResponse } from "next/server"

// Temporary diagnostic — NOT part of any real feature. Echoes back exactly
// what this serverless function's `request.url` contains, to determine
// whether a given query param (specifically anon_transfer_token) ever
// arrives at all on Vercel, or gets stripped somewhere upstream of our own
// code (edge/CDN layer) before the function runs. Safe to delete once the
// anon_transfer_token investigation concludes — gated behind the same flag
// every other debug route uses.
const ALLOWED = process.env.NEXT_PUBLIC_SHOW_DEBUG_WIDGETS !== "false"

export async function GET(request: NextRequest) {
  if (!ALLOWED) {
    return NextResponse.json({ error: "Debug routes are disabled" }, { status: 404 })
  }
  const url = new URL(request.url)
  return NextResponse.json({
    rawUrl: request.url,
    pathname: url.pathname,
    search: url.search,
    searchParams: Object.fromEntries(url.searchParams.entries()),
    headers: Object.fromEntries(request.headers.entries()),
  })
}
