"use client"

import { useEffect } from "react"

// Dev-only visibility into Auth0 Agent Detection's verdict. This is advisory
// only — it never blocks or changes anything for the visitor. Real
// enforcement belongs in the AAD dashboard's policy or a server-side check
// against event.detail.eventId; never trust this client-side value server-side.
export function AadResultLogger() {
  useEffect(() => {
    if (process.env.NODE_ENV !== "development") return

    function onAadResult(event: Event) {
      const detail = (event as CustomEvent).detail
      // eslint-disable-next-line no-console
      console.log("[aad:result] category:", detail?.category, "agent:", detail?.agent)
    }

    window.addEventListener("aad:result", onAadResult)
    return () => window.removeEventListener("aad:result", onAadResult)
  }, [])

  return null
}
