"use client"

import { useEffect } from "react"
import { recordBrowsingInterest, type BrowsingInterest } from "@/lib/anon-session-client"

// Drop this into a shop/category page or a product detail page (server
// components can't call lib/anon-session-client.ts directly, it's
// browser-only) to capture category-level browsing interest as anonymous
// session metadata. Re-fires whenever `interest.value` (the category)
// actually changes — including a client-side category switch that reuses
// this component without a full remount — not just once per mount;
// recordBrowsingInterest itself dedupes against the last category actually
// sent, so this never re-syncs the SAME category twice in a row.
export function RecordBrowsingInterest({ interest }: { interest: BrowsingInterest }) {
  useEffect(() => {
    recordBrowsingInterest(interest)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [interest.type, interest.value, interest.label])

  return null
}
