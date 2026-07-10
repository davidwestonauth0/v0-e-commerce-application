"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"

// The (store) layout's getUser() call isn't re-run by Next.js when navigating
// between sibling pages that share it, so a session killed elsewhere (e.g.
// Auth0 back-channel logout) doesn't show up in the header until something
// forces the layout to refetch. Re-check when the tab regains focus.
export function SessionRefresher() {
  const router = useRouter()

  useEffect(() => {
    const onFocus = () => router.refresh()
    const onVisibility = () => {
      if (document.visibilityState === "visible") router.refresh()
    }
    window.addEventListener("focus", onFocus)
    document.addEventListener("visibilitychange", onVisibility)
    return () => {
      window.removeEventListener("focus", onFocus)
      document.removeEventListener("visibilitychange", onVisibility)
    }
  }, [router])

  return null
}
