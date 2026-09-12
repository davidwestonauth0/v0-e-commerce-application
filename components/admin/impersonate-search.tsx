"use client"

import { useRef, useState } from "react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import {
  searchUsers,
  startImpersonation,
  pollImpersonationApproval,
  completeImpersonation,
} from "@/app/admin/impersonate/actions"
import type { ManagementUserSummary } from "@/lib/auth0-management"

const DEFAULT_POLL_INTERVAL_MS = 5000

export function ImpersonateSearch() {
  const [email, setEmail] = useState("")
  const [results, setResults] = useState<ManagementUserSummary[]>([])
  const [error, setError] = useState<string | null>(null)
  const [isSearching, setIsSearching] = useState(false)
  // Distinct from a plain "loading" flag so the search results list can
  // render a specific status per pending target, and so the UI (unlike the
  // previous version) has something to show while the admin's request sits
  // waiting on the target user to approve or deny the push on their device —
  // this can take up to two minutes, not something a disabled button alone
  // should silently absorb.
  const [pendingUserId, setPendingUserId] = useState<string | null>(null)
  const [statusText, setStatusText] = useState<string | null>(null)
  const cancelledRef = useRef(false)

  function reset() {
    cancelledRef.current = true
    setPendingUserId(null)
    setStatusText(null)
  }

  async function handleSearch() {
    setError(null)
    setIsSearching(true)
    try {
      const result = await searchUsers(email)
      if (result.ok) {
        setResults(result.users)
      } else {
        setError(result.error)
        setResults([])
      }
    } finally {
      setIsSearching(false)
    }
  }

  async function pollOnce(
    userId: string,
    authReqId: string,
    deadline: number,
    intervalMs: number,
  ): Promise<void> {
    if (cancelledRef.current) return
    const result = await pollImpersonationApproval(authReqId)
    console.log("[impersonate] poll response:", { authReqId, result, remainingMs: deadline - Date.now() })

    if (result.status === "approved") {
      if (cancelledRef.current) return
      setStatusText("Approved — signing in as this user…")
      const complete = await completeImpersonation(userId)
      console.log("[impersonate] completeImpersonation response:", complete)
      if (cancelledRef.current) return
      if (complete.ok) {
        // Hard navigation, not router.push — this URL bounces through
        // Auth0's own domain (logout, then login/authorize) and needs
        // cookies to actually take effect along the way.
        window.location.assign(complete.redirectUrl)
        return
      }
      setError(complete.error)
      reset()
      return
    }

    if (result.status === "denied") {
      setError(`User declined support access: ${result.reason}`)
      reset()
      return
    }

    if (result.status === "error") {
      setError(result.error)
      reset()
      return
    }

    // status === "pending"
    if (Date.now() >= deadline) {
      console.log("[impersonate] poll deadline reached, giving up:", { authReqId })
      setError("User did not respond in time — the push request expired.")
      reset()
      return
    }
    setTimeout(() => pollOnce(userId, authReqId, deadline, intervalMs), intervalMs)
  }

  async function handleImpersonate(userId: string) {
    setError(null)
    cancelledRef.current = false
    setPendingUserId(userId)
    setStatusText("Sending approval request to user's device…")

    const started = await startImpersonation(userId)
    if (cancelledRef.current) return
    if (!started.ok) {
      setError(started.error)
      reset()
      return
    }

    setStatusText("Waiting for user to approve on their device…")
    const deadline = Date.now() + started.expiresInSeconds * 1000
    const intervalMs = Math.max(started.intervalSeconds * 1000, DEFAULT_POLL_INTERVAL_MS)
    pollOnce(userId, started.authReqId, deadline, intervalMs)
  }

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <Input
          type="email"
          placeholder="customer@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") handleSearch()
          }}
        />
        <Button onClick={handleSearch} disabled={isSearching || !email}>
          {isSearching ? "Searching…" : "Search"}
        </Button>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {results.length > 0 && (
        <ul className="space-y-2">
          {results.map((user) => {
            const isPending = pendingUserId === user.user_id
            return (
              <li
                key={user.user_id}
                className="flex items-center justify-between border border-border rounded-lg p-3"
              >
                <div>
                  <p className="font-medium">{user.name || user.email}</p>
                  <p className="text-sm text-muted-foreground">{user.email}</p>
                  {isPending && statusText && (
                    <p className="flex items-center gap-2 text-sm text-muted-foreground mt-1">
                      <Spinner className="h-3 w-3" />
                      {statusText}
                    </p>
                  )}
                </div>
                {isPending ? (
                  <Button size="sm" variant="outline" onClick={reset}>
                    Cancel
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pendingUserId !== null}
                    onClick={() => handleImpersonate(user.user_id)}
                  >
                    Log in as this user
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
