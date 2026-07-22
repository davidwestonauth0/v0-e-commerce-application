"use client"

import { useEffect } from "react"
import { endAnonymousSession, getStoredAnonymousSessionToken } from "@/lib/anon-session-client"

// Auth0 doesn't auto-invalidate an anonymous session once the guest logs in
// — close it out explicitly. Runs client-side (not in the login callback)
// because the session token lives in localStorage, which a server component
// can't read.
export function AnonymousSessionCleanup({ isAuthenticated }: { isAuthenticated: boolean }) {
  useEffect(() => {
    if (!isAuthenticated) return
    if (!getStoredAnonymousSessionToken()) return
    endAnonymousSession()
  }, [isAuthenticated])

  return null
}
