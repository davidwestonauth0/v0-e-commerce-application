"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { startRegistration } from "@simplewebauthn/browser"
import { Fingerprint } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"

interface EnrollResponse {
  id: string
  type: string
  authn_params_public_key?: unknown
  auth_session?: string
  [key: string]: unknown
}

function extractWebAuthnOptions(data: EnrollResponse): unknown {
  // Auth0 has used both `authn_params_public_key` and `auth_params` over time.
  // Fall back to the whole response if neither key is present.
  if (data.authn_params_public_key) return data.authn_params_public_key
  const fallback = (data as Record<string, unknown>).auth_params
  return fallback ?? data
}

export function PasskeyEnrollmentButton() {
  const router = useRouter()
  const [isPending, setIsPending] = useState(false)

  async function enroll() {
    setIsPending(true)
    try {
      const startRes = await fetch("/api/account/authentication-methods", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "passkey" }),
      })
      const startBody = await startRes.json()
      if (!startRes.ok) {
        throw new Error(startBody.error || `Enrollment failed (${startRes.status})`)
      }
      const enrollment = startBody.data as EnrollResponse
      // Guard: Auth0 must return an `id` for the pending enrollment — without it
      // the verify URL becomes /undefined/verify and the request fails.
      if (!enrollment.id) {
        console.error("[passkey] enrollment response missing id:", enrollment)
        throw new Error(
          "Passkey enrollment failed: Auth0 did not return an enrollment ID. " +
          "Check server logs for the full enrollment response.",
        )
      }
      const optionsJSON = extractWebAuthnOptions(enrollment) as Parameters<
        typeof startRegistration
      >[0]["optionsJSON"]

      const credential = await startRegistration({ optionsJSON })

      const verifyRes = await fetch(
        `/api/account/authentication-methods/${encodeURIComponent(enrollment.id)}/verify`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            authn_response: credential,
            ...(enrollment.auth_session ? { auth_session: enrollment.auth_session } : {}),
          }),
        },
      )
      if (!verifyRes.ok && verifyRes.status !== 204) {
        const body = await verifyRes.json().catch(() => ({}))
        throw new Error(body.error || `Verification failed (${verifyRes.status})`)
      }

      toast.success("Passkey added")
      router.refresh()
    } catch (err) {
      // WebAuthn aborts (user cancellation) come through as DOMException.
      const message =
        err instanceof Error
          ? err.name === "NotAllowedError" || err.name === "AbortError"
            ? "Passkey enrollment cancelled"
            : err.message
          : "Could not add passkey"
      toast.error(message)
    } finally {
      setIsPending(false)
    }
  }

  return (
    <Button variant="outline" size="sm" onClick={enroll} disabled={isPending}>
      {isPending ? (
        <Spinner className="h-4 w-4 mr-2" />
      ) : (
        <Fingerprint className="h-4 w-4 mr-2" />
      )}
      Add passkey
    </Button>
  )
}
