"use client"

import { useEffect, useRef } from "react"
import { recordBrowsingInterest, type BrowsingInterest } from "@/lib/anon-session-client"

// Fires once per mount — drop this into a shop/category page or a product
// detail page (server components can't call lib/anon-session-client.ts
// directly, it's browser-only) to capture first-touch, category-level
// browsing interest as anonymous session metadata. See
// recordBrowsingInterest's own comment for why this is category-level and
// first-touch only, not a running log.
export function RecordBrowsingInterest({ interest }: { interest: BrowsingInterest }) {
  const firedRef = useRef(false)

  useEffect(() => {
    if (firedRef.current) return
    firedRef.current = true
    recordBrowsingInterest(interest)
    // Deliberately NOT re-running on `interest` identity changes within the
    // same mount (e.g. client-side category switch) — first touch per page
    // load is the intended granularity here, matching the metadata's own
    // creation-only, first-touch semantics.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  return null
}
