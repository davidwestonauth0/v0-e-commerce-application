"use client"

import { useEffect, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { QRCodeSVG } from "qrcode.react"
import { Bell } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { pushSuppressRefresh } from "@/lib/suppress-refresh"
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"

interface EnrollResponse {
  id: string
  type: string
  barcode_uri?: string
  manual_input_code?: string
  auth_session?: string
}

// Push enrollment's /verify only accepts auth_session — no otp_code, unlike
// TOTP/phone — because confirmation depends on the user approving the push
// on their device (Auth0 Guardian) rather than typing anything back here.
// Auth0 doesn't document a distinct "still pending" error for this endpoint,
// so every failed poll is treated as "not approved yet" until POLL_TIMEOUT_MS
// elapses, at which point the last error is surfaced for real.
const POLL_INTERVAL_MS = 3000
const POLL_TIMEOUT_MS = 2 * 60 * 1000

// Persisted across the exact interruption this flow requires — leaving the
// tab to approve the push in the Auth0 Guardian app. On mobile this isn't
// just a focus change: backgrounding the tab commonly gets it discarded
// under memory pressure, and coming back re-loads the page from scratch,
// wiping all in-memory React state (suppressing SessionRefresher's
// router.refresh() can't help — there's no component left alive to suppress
// anything). sessionStorage survives that reload, so on remount this can
// notice a still-valid pending enrollment and resume polling automatically,
// the same pattern lib/agent/chat-persistence.ts uses for the guest sign-in
// redirect round trip.
const STORAGE_KEY = "maison_push_enrollment"

interface PendingPushEnrollment {
  id: string
  authSession: string
  deadline: number
  barcodeUri?: string
}

function loadPending(): PendingPushEnrollment | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as PendingPushEnrollment
    if (!parsed.id || !parsed.authSession || !parsed.deadline) return null
    if (Date.now() >= parsed.deadline) {
      sessionStorage.removeItem(STORAGE_KEY)
      return null
    }
    return parsed
  } catch {
    return null
  }
}

function savePending(pending: PendingPushEnrollment): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(pending))
  } catch {
    // Storage unavailable/full — resume-after-reload just won't work.
  }
}

function clearPending(): void {
  try {
    sessionStorage.removeItem(STORAGE_KEY)
  } catch {
    // ignore
  }
}

export function PushEnrollmentDialog() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [enrollment, setEnrollment] = useState<EnrollResponse | null>(null)
  const [isStarting, setIsStarting] = useState(false)
  const [isPolling, setIsPolling] = useState(false)
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const cancelledRef = useRef(false)

  function stopPolling() {
    cancelledRef.current = true
    if (pollTimerRef.current) clearTimeout(pollTimerRef.current)
    pollTimerRef.current = null
  }

  function reset() {
    stopPolling()
    clearPending()
    setEnrollment(null)
    setIsStarting(false)
    setIsPolling(false)
  }

  function handleOpenChange(next: boolean) {
    setOpen(next)
    if (!next) reset()
  }

  async function pollOnce(id: string, authSession: string, deadline: number): Promise<void> {
    if (cancelledRef.current) return
    try {
      const res = await fetch(
        `/api/account/authentication-methods/${encodeURIComponent(id)}/verify`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ auth_session: authSession }),
        },
      )
      // Auth0's My Account API can answer this endpoint with a non-error
      // status before the user has actually approved the push on their
      // device — res.ok alone isn't proof of completion. The body's
      // `confirmed` field (per Auth0's spec) is the real signal; treating
      // any 2xx as done made this close instantly, before there was any
      // chance to even scan the QR code.
      if (res.ok || res.status === 204) {
        const body = await res.json().catch(() => ({}))
        const confirmed = Boolean(body?.data?.confirmed)
        console.log("[push] verify response:", { status: res.status, confirmed, body })
        if (confirmed) {
          if (cancelledRef.current) return
          setIsPolling(false)
          toast.success("Push notifications enabled")
          setOpen(false)
          reset()
          router.refresh()
          return
        }
      } else {
        const body = await res.json().catch(() => ({}))
        console.log("[push] verify not yet confirmed:", body)
      }
    } catch (err) {
      console.log("[push] verify poll error:", err)
    }
    if (cancelledRef.current) return
    if (Date.now() >= deadline) {
      setIsPolling(false)
      clearPending()
      toast.error("Approval not received in time — open Auth0 Guardian and try again")
      return
    }
    pollTimerRef.current = setTimeout(() => pollOnce(id, authSession, deadline), POLL_INTERVAL_MS)
  }

  function beginPolling(pending: PendingPushEnrollment) {
    cancelledRef.current = false
    setIsPolling(true)
    savePending(pending)
    pollOnce(pending.id, pending.authSession, pending.deadline)
  }

  async function start() {
    setIsStarting(true)
    try {
      const res = await fetch("/api/account/authentication-methods", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "push-notification" }),
      })
      const body = await res.json()
      if (!res.ok) {
        throw new Error(body.error || `Enrollment failed (${res.status})`)
      }
      const data = body.data as EnrollResponse
      if (!data.id || !data.auth_session) {
        throw new Error("Push enrollment failed: missing id or auth_session in start response")
      }
      setEnrollment(data)
      beginPolling({
        id: data.id,
        authSession: data.auth_session,
        deadline: Date.now() + POLL_TIMEOUT_MS,
        barcodeUri: data.barcode_uri,
      })
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not start enrollment")
    } finally {
      setIsStarting(false)
    }
  }

  useEffect(() => stopPolling, [])

  // Resume-on-mount: if the tab got discarded/reloaded (see the STORAGE_KEY
  // comment above) while a poll was in flight, sessionStorage still has it —
  // pick it back up and reopen the dialog instead of leaving the user with
  // no visible sign anything was in progress, and no way for the approval
  // they're about to give (or already gave) to ever get picked up.
  useEffect(() => {
    const pending = loadPending()
    if (!pending) return
    setEnrollment({ id: pending.id, type: "push-notification", auth_session: pending.authSession, barcode_uri: pending.barcodeUri })
    setOpen(true)
    beginPolling(pending)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // SessionRefresher calls router.refresh() when the tab regains focus —
  // exactly what happens when the user switches to the Guardian app to
  // approve the push, then switches back. That refresh re-fetches the whole
  // Server Component tree and can remount client subtrees below it,
  // including this dialog, silently resetting isPolling/enrollment/open back
  // to their initial values mid-flow. Hold the veto for as long as a poll is
  // actually in flight so that focus-regain doesn't blow the dialog away
  // right when the user comes back to see it confirm.
  useEffect(() => {
    if (!isPolling) return
    return pushSuppressRefresh()
  }, [isPolling])

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" onClick={() => start()}>
          <Bell className="h-4 w-4 mr-2" />
          Add push notifications
        </Button>
      </DialogTrigger>
      <DialogContent
        // While a poll is in flight, the auth_session on Auth0's side is
        // still live and can still be confirmed — closing the dialog here
        // (whether by outside click, Escape, or a mobile browser treating
        // switching to the Guardian app and back as an outside interaction)
        // stops pollOnce's recursive setTimeout for good via the unmount
        // cleanup below, so the approval the user is about to give on their
        // device would never get picked up. Block dismissal by anything
        // other than the explicit Cancel button while polling.
        onPointerDownOutside={(e) => { if (isPolling) e.preventDefault() }}
        onInteractOutside={(e) => { if (isPolling) e.preventDefault() }}
        onEscapeKeyDown={(e) => { if (isPolling) e.preventDefault() }}
      >
        <DialogHeader>
          <DialogTitle>Add push notifications</DialogTitle>
          <DialogDescription>
            Scan the QR code with the Auth0 Guardian app, then approve the
            request it sends you. Keep this open until it confirms.
          </DialogDescription>
        </DialogHeader>

        {isStarting || !enrollment ? (
          <div className="flex items-center justify-center py-12">
            <Spinner className="h-6 w-6" />
          </div>
        ) : (
          <div className="space-y-4">
            {enrollment.barcode_uri && (
              <div className="flex justify-center bg-white p-4 rounded-lg border">
                <QRCodeSVG value={enrollment.barcode_uri} size={192} />
              </div>
            )}
            {isPolling && (
              <div className="flex items-center justify-center gap-2 text-sm text-muted-foreground">
                <Spinner className="h-4 w-4" />
                Waiting for approval…
              </div>
            )}
          </div>
        )}

        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost">Cancel</Button>
          </DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
