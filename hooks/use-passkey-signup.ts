"use client"

import { useRef, useState } from "react"
import { startRegistration } from "@simplewebauthn/browser"

// Shared by GuestPasskeyPromotion and GuestLoginPrompt — both drive the same
// native passkey SIGNUP flow (POST /passkey/start then /passkey/complete,
// lib/mcp/signup.ts), which can now come back asking for an email and/or
// phone verification code before Auth0 will create the user. Centralized
// here so the retry state machine (see below) only has to be gotten right
// once.
//
// https://auth0.com/docs/authenticate/passkeys — identifier verification on
// native passkey signup: Auth0 sends the code(s) as part of /passkey/start's
// response (verification_required), BEFORE the browser creates the passkey.
// Codes must be collected before navigator.credentials.create() runs —
// failing verification after the passkey exists would leave it orphaned on
// the device for an account that was never created. If a submitted code is
// wrong but the session is still alive, Auth0's /oauth/token response
// carries a (possibly new) auth_session and the identifiers still needing a
// code — retry with the SAME credential (never create a second passkey)
// and only the corrected codes.
export type PasskeySignupIdentifier = "email" | "phone"

interface PasskeyStartData {
  auth_session: string
  authn_params_public_key: unknown
  verification_required?: PasskeySignupIdentifier[]
}

export type PasskeySignupStatus = "idle" | "starting" | "awaiting-codes" | "verifying" | "done"

export type PasskeySignupErrorKind = "cancelled" | "mfa_required" | "error"

export interface UsePasskeySignupOptions {
  onSuccess: (redirectUrl: string) => void
  // mfa_required means the verification codes were accepted but the tenant
  // also requires MFA — distinct from "error" so callers don't show a
  // "wrong code" message for it.
  onError: (message: string, kind: PasskeySignupErrorKind) => void
}

export function usePasskeySignup({ onSuccess, onError }: UsePasskeySignupOptions) {
  const [status, setStatus] = useState<PasskeySignupStatus>("idle")
  const [verificationRequired, setVerificationRequired] = useState<PasskeySignupIdentifier[]>([])

  // Held across a verification retry. credentialRef is set at most once per
  // signup attempt — reused on every retry rather than recreated.
  const publicKeyRef = useRef<unknown>(null)
  const credentialRef = useRef<unknown>(null)
  const authSessionRef = useRef<string | null>(null)
  const returnToRef = useRef<string>("")

  function reset() {
    publicKeyRef.current = null
    credentialRef.current = null
    authSessionRef.current = null
    setVerificationRequired([])
    setStatus("idle")
  }

  async function proceed(verification: Partial<Record<PasskeySignupIdentifier, string>> | undefined) {
    setStatus("verifying")
    try {
      if (!credentialRef.current) {
        // Only ceremony per signup attempt — a wrong-code retry below
        // reuses this same credential instead of calling this again.
        credentialRef.current = await startRegistration({
          optionsJSON: publicKeyRef.current as Parameters<typeof startRegistration>[0]["optionsJSON"],
        })
      }
    } catch (err) {
      const isCancel = err instanceof Error && (err.name === "NotAllowedError" || err.name === "AbortError")
      // A cancelled/failed biometric prompt doesn't invalidate the session
      // or the codes already entered — let the user just try the prompt
      // again rather than making them re-request codes.
      setStatus(verificationRequired.length > 0 ? "awaiting-codes" : "idle")
      onError(isCancel ? "Passkey cancelled" : err instanceof Error ? err.message : "Could not create passkey", isCancel ? "cancelled" : "error")
      return
    }

    try {
      const completeRes = await fetch("/api/auth/passkey/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          auth_session: authSessionRef.current,
          authn_response: credentialRef.current,
          return_to: returnToRef.current,
          verification,
        }),
      })
      const completeBody = (await completeRes.json()) as {
        redirect_url?: string
        error?: string
        auth_session?: string
        verification_required?: PasskeySignupIdentifier[]
        mfa_required?: boolean
      }

      if (completeRes.ok && completeBody.redirect_url) {
        setStatus("done")
        onSuccess(completeBody.redirect_url)
        return
      }

      if (completeRes.status === 400 && completeBody.auth_session && completeBody.verification_required?.length) {
        authSessionRef.current = completeBody.auth_session
        setVerificationRequired(completeBody.verification_required)
        setStatus("awaiting-codes")
        onError(completeBody.error ?? "One or more codes were incorrect", "error")
        return
      }

      if (completeRes.status === 403 && completeBody.mfa_required) {
        // Codes were accepted; nothing left to retry on this session. This
        // app has no native-passkey MFA step-up UI yet, so surface it as a
        // dead end rather than pretending it's a wrong-code retry.
        reset()
        onError(completeBody.error ?? "Additional verification is required to finish signing up", "mfa_required")
        return
      }

      // Not retryable (no auth_session, or a different error) — the session
      // and/or the passkey this client created can no longer be used.
      reset()
      onError(completeBody.error ?? `Registration complete failed (${completeRes.status})`, "error")
    } catch (err) {
      reset()
      onError(err instanceof Error ? err.message : "Could not complete passkey signup", "error")
    }
  }

  async function start(options: { email?: string; name?: string; returnTo: string }) {
    setStatus("starting")
    returnToRef.current = options.returnTo
    try {
      const startRes = await fetch("/api/auth/passkey/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: options.email, name: options.name }),
      })
      const startBody = (await startRes.json()) as { data?: PasskeyStartData; error?: string }
      if (!startRes.ok || !startBody.data) {
        throw new Error(startBody.error ?? `Registration start failed (${startRes.status})`)
      }

      const { auth_session, authn_params_public_key, verification_required } = startBody.data
      authSessionRef.current = auth_session
      publicKeyRef.current = authn_params_public_key

      if (verification_required && verification_required.length > 0) {
        setVerificationRequired(verification_required)
        setStatus("awaiting-codes")
        return
      }

      await proceed(undefined)
    } catch (err) {
      reset()
      onError(err instanceof Error ? err.message : "Could not start passkey creation", "error")
    }
  }

  // Called once the user has entered a code for every identifier currently
  // in verificationRequired. Only the currently-required codes need
  // sending — a previously-correct code is remembered server-side for the
  // life of the session.
  function submitCodes(codes: Partial<Record<PasskeySignupIdentifier, string>>) {
    return proceed(codes)
  }

  return { status, verificationRequired, start, submitCodes, reset }
}
