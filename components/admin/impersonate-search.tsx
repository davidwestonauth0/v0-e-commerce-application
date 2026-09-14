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

interface LogEntry {
  time: string
  label: string
  tone: "pending" | "success" | "warning" | "error"
}

function timestamp(): string {
  return new Date().toLocaleTimeString([], { hour12: false, minute: "2-digit", second: "2-digit" })
}

const TONE_CLASS: Record<LogEntry["tone"], string> = {
  pending: "text-muted-foreground",
  success: "text-emerald-600 dark:text-emerald-500",
  warning: "text-amber-600 dark:text-amber-500",
  error: "text-destructive",
}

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
  // Kept separate from pendingUserId/reset() — the log should stay attached
  // to whichever user it belongs to and stay visible after polling stops
  // (approved/denied/timed out/errored), not disappear the instant the
  // "pending" state clears, so the admin can review the whole sequence of
  // polls that led to the outcome.
  const [logUserId, setLogUserId] = useState<string | null>(null)
  const [pollLog, setPollLog] = useState<LogEntry[]>([])
  const cancelledRef = useRef(false)

  function appendLog(label: string, tone: LogEntry["tone"]) {
    setPollLog((prev) => [...prev, { time: timestamp(), label, tone }])
  }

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
    attempt: number,
  ): Promise<void> {
    if (cancelledRef.current) return
    const result = await pollImpersonationApproval(authReqId)
    console.log("[impersonate] poll response:", { authReqId, result, remainingMs: pollDeadline - Date.now() })

    if (result.status === "approved") {
      appendLog(`Poll #${attempt}: approved`, "success")
      if (cancelledRef.current) return
      setStatusText("Approved — signing in as this user…")
      const complete = await completeImpersonation(userId)
      console.log("[impersonate] completeImpersonation response:", complete)
      if (cancelledRef.current) return
      if (complete.ok) {
        appendLog("Session exchange succeeded — redirecting…", "success")
        // Hard navigation, not router.push — this URL bounces through
        // Auth0's own domain (logout, then login/authorize) and needs
        // cookies to actually take effect along the way.
        window.location.assign(complete.redirectUrl)
        return
      }
      appendLog(`Session exchange failed: ${complete.error}`, "error")
      setOutcome({ kind: "error", message: complete.error })
      reset()
      return
    }

    if (result.status === "denied") {
      appendLog(`Poll #${attempt}: denied — ${result.reason}`, "warning")
      setOutcome({ kind: "denied", reason: result.reason })
      reset()
      return
    }

    if (result.status === "error") {
      appendLog(`Poll #${attempt}: error — ${result.error}`, "error")
      setOutcome({ kind: "error", message: result.error })
      reset()
      return
    }

    // status === "pending"
    appendLog(`Poll #${attempt}: pending`, "pending")
    if (Date.now() >= pollDeadline) {
      console.log("[impersonate] poll deadline reached, giving up:", { authReqId })
      appendLog("Request expired — no response from user", "error")
      setOutcome({ kind: "timeout" })
      reset()
      return
    }
    setTimeout(() => pollOnce(userId, authReqId, pollDeadline, intervalMs, attempt + 1), intervalMs)
  }

  async function handleImpersonate(userId: string) {
    setError(null)
    setOutcome(null)
    cancelledRef.current = false
    setPendingUserId(userId)
    setStatusText("Sending approval request to user's device…")
    setLogUserId(userId)
    setPollLog([])
    appendLog("Push approval request sent to user's device", "pending")

    const started = await startImpersonation(userId)
    if (cancelledRef.current) return
    if (!started.ok) {
      appendLog(`Failed to start: ${started.error}`, "error")
      setOutcome({ kind: "error", message: started.error })
      reset()
      return
    }

    const intervalMs = Math.max(started.intervalSeconds * 1000, DEFAULT_POLL_INTERVAL_MS)
    setStatusText("Waiting for user to approve on their device…")
    setIntervalSeconds(Math.round(intervalMs / 1000))
    setDeadline(Date.now() + started.expiresInSeconds * 1000)
    pollOnce(userId, started.authReqId, Date.now() + started.expiresInSeconds * 1000, intervalMs, 1)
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
            const showLog = logUserId === user.user_id && pollLog.length > 0
            return (
              <li
                key={user.user_id}
                className="border border-border rounded-lg p-3"
              >
                <div className="flex items-center justify-between">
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
                </div>
                {showLog && (
                  <ul className="mt-3 border-t border-border pt-2 space-y-1 max-h-40 overflow-y-auto font-mono text-xs">
                    {pollLog.map((entry, i) => (
                      <li key={i} className={TONE_CLASS[entry.tone]}>
                        <span className="text-muted-foreground">{entry.time}</span> {entry.label}
                      </li>
                    ))}
                  </ul>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
