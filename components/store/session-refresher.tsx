"use client"

import { useEffect } from "react"
import { useRouter } from "next/navigation"
import { isRefreshSuppressed } from "@/lib/suppress-refresh"

// The (store) layout's getUser() call isn't re-run by Next.js when navigating
// between sibling pages that share it, so a session killed elsewhere (e.g.
// Auth0 back-channel logout) doesn't show up in the header until something
// forces the layout to refetch. Re-check when the tab regains focus.
export function SessionRefresher() {
  const router = useRouter()

  useEffect(() => {
    // router.refresh() re-fetches the whole Server Component tree, which can
    // remount client subtrees below it — including ones with in-progress
    // local state that must survive the very focus/visibility cycle this is
    // reacting to, e.g. a push-enrollment dialog polling while the user
    // switches to the Guardian app and back. Those flows hold
    // pushSuppressRefresh() while active.
    const onFocus = () => { if (!isRefreshSuppressed()) router.refresh() }
    const onVisibility = () => {
      if (document.visibilityState === "visible" && !isRefreshSuppressed()) router.refresh()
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
