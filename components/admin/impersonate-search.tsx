"use client"

import { useEffect, useRef, useState } from "react"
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

type Outcome =
  | { kind: "denied"; reason: string }
  | { kind: "timeout" }
  | { kind: "error"; message: string }

export function ImpersonateSearch() {
  const [email, setEmail] = useState("")
  const [results, setResults] = useState<ManagementUserSummary[]>([])
  const [error, setError] = useState<string | null>(null)
  const [isSearching, setIsSearching] = useState(false)
  // Distinct from a plain "loading" flag so the search results list can
  // render a specific status per pending target — this can take up to two
  // minutes (a CIBA push to the target user's device), not something a
  // disabled button alone should silently absorb.
  const [pendingUserId, setPendingUserId] = useState<string | null>(null)
  const [statusText, setStatusText] = useState<string | null>(null)
  const [intervalSeconds, setIntervalSeconds] = useState<number | null>(null)
  const [deadline, setDeadline] = useState<number | null>(null)
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null)
  const [outcome, setOutcome] = useState<Outcome | null>(null)
  const cancelledRef = useRef(false)

  function reset() {
    cancelledRef.current = true
    setPendingUserId(null)
    setStatusText(null)
    setIntervalSeconds(null)
    setDeadline(null)
    setSecondsLeft(null)
  }

  // Live countdown to the CIBA request's actual expiry, ticking once a
  // second — gives the admin a concrete sense of how long they're waiting on
  // (up to two minutes for a push), rather than a spinner with no end in sight.
  useEffect(() => {
    if (deadline === null) return
    const tick = () => setSecondsLeft(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)))
    tick()
    const id = setInterval(tick, 1000)
    return () => clearInterval(id)
  }, [deadline])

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
    pollDeadline: number,
    intervalMs: number,
  ): Promise<void> {
    if (cancelledRef.current) return
    const result = await pollImpersonationApproval(authReqId)
    console.log("[impersonate] poll response:", { authReqId, result, remainingMs: pollDeadline - Date.now() })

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
      setOutcome({ kind: "error", message: complete.error })
      reset()
      return
    }

    if (result.status === "denied") {
      setOutcome({ kind: "denied", reason: result.reason })
      reset()
      return
    }

    if (result.status === "error") {
      setOutcome({ kind: "error", message: result.error })
      reset()
      return
    }

    // status === "pending"
    if (Date.now() >= pollDeadline) {
      console.log("[impersonate] poll deadline reached, giving up:", { authReqId })
      setOutcome({ kind: "timeout" })
      reset()
      return
    }
    setTimeout(() => pollOnce(userId, authReqId, pollDeadline, intervalMs), intervalMs)
  }

  async function handleImpersonate(userId: string) {
    setError(null)
    setOutcome(null)
    cancelledRef.current = false
    setPendingUserId(userId)
    setStatusText("Sending approval request to user's device…")

    const started = await startImpersonation(userId)
    if (cancelledRef.current) return
    if (!started.ok) {
      setOutcome({ kind: "error", message: started.error })
      reset()
      return
    }

    const intervalMs = Math.max(started.intervalSeconds * 1000, DEFAULT_POLL_INTERVAL_MS)
    setStatusText("Waiting for user to approve on their device…")
    setIntervalSeconds(Math.round(intervalMs / 1000))
    setDeadline(Date.now() + started.expiresInSeconds * 1000)
    pollOnce(userId, started.authReqId, Date.now() + started.expiresInSeconds * 1000, intervalMs)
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
      {outcome && (
        <p
          className={
            outcome.kind === "denied"
              ? "text-sm text-amber-600 dark:text-amber-500"
              : "text-sm text-destructive"
          }
        >
          {outcome.kind === "denied" && `User declined support access: ${outcome.reason}`}
          {outcome.kind === "timeout" && "User did not respond in time — the push request expired."}
          {outcome.kind === "error" && outcome.message}
        </p>
      )}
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
                    <div className="mt-1 space-y-0.5">
                      <p className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Spinner className="h-3 w-3" />
                        {statusText}
                      </p>
                      {secondsLeft !== null && intervalSeconds !== null && (
                        <p className="text-xs text-muted-foreground">
                          Checking every {intervalSeconds}s — expires in {secondsLeft}s
                        </p>
                      )}
                    </div>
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
