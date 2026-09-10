"use client"

// Lets a client component temporarily veto SessionRefresher's
// focus/visibilitychange-triggered router.refresh() — that refresh re-fetches
// the whole Server Component tree, which can remount client subtrees below
// it (see components/store/session-refresher.tsx). Anything with local state
// that must survive a background/foreground cycle — e.g.
// push-enrollment-dialog.tsx polling while the user switches to the Guardian
// app and back — should hold this while active.
let suppressCount = 0

export function pushSuppressRefresh(): () => void {
  suppressCount += 1
  let released = false
  return () => {
    if (released) return
    released = true
    suppressCount = Math.max(0, suppressCount - 1)
  }
}

export function isRefreshSuppressed(): boolean {
  return suppressCount > 0
}
