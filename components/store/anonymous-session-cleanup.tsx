"use client"

import { useEffect } from "react"
import { endAnonymousSession } from "@/lib/anon-session-client"

// @auth0/nextjs-auth0 (≥4.33.0) automatically clears the auth0_anon cookie on
// login (clearAnonymousSessionOnLogin defaults to true), so this component is
// effectively a no-op for the cookie itself. We still call endAnonymousSession()
// to clear our own client-side metadata cache on sign-in.
export function AnonymousSessionCleanup({ isAuthenticated }: { isAuthenticated: boolean }) {
  useEffect(() => {
    if (!isAuthenticated) return
    void endAnonymousSession()
  }, [isAuthenticated])

  return null
}
