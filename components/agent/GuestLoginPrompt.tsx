"use client"

import { useState } from "react"
import { startAuthentication } from "@simplewebauthn/browser"
import { Fingerprint, Loader2, Mail, LogIn } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp"
import { toast } from "sonner"
import { usePasskeySignup, type PasskeySignupIdentifier } from "@/hooks/use-passkey-signup"
import { withAnonTransferToken } from "@/lib/anon-session-client"

const IDENTIFIER_LABEL: Record<PasskeySignupIdentifier, string> = { email: "email", phone: "phone" }

interface GuestLoginPromptProps {
  email?: string
  name?: string
  // Called immediately before any of the three sign-in paths navigate away,
  // so the caller can snapshot the chat transcript first — see
  // lib/agent/chat-persistence.ts. All three end in a full-page redirect
  // (even passkey/OTP, via bridgeRefreshTokenToSessionUrl), so this always runs.
  onBeforeRedirect: () => void
}

type Step =
  | "idle"
  | "passkey-trying-login"
  | "passkey-login-failed"
  | "passkey-signing-up"
  | "otp-need-email"
  | "otp-starting"
  | "otp-sent"
  | "otp-verifying"
  | "done"

function buildReturnTo(): string {
  const url = new URL(window.location.href)
  url.searchParams.set("agent_login", "done")
  return url.toString()
}

export function GuestLoginPrompt({ email: initialEmail, name, onBeforeRedirect }: GuestLoginPromptProps) {
  const [step, setStep] = useState<Step>("idle")
  const [email, setEmail] = useState(initialEmail ?? "")
  const [otpAuthSession, setOtpAuthSession] = useState<string | null>(null)
  const [otpCode, setOtpCode] = useState("")
  const [verificationCodes, setVerificationCodes] = useState<Partial<Record<PasskeySignupIdentifier, string>>>({})

  // Single choke point for all three conversion paths (passkey login,
  // passkey signup, OTP) — must go through withAnonTransferToken, same as
  // every other guest→authenticated redirect in this app, or the guest's
  // cart/browsing-interest metadata never reaches the signed-in account.
  async function redirectTo(url: string) {
    onBeforeRedirect()
    setStep("done")
    window.location.assign(await withAnonTransferToken(url))
  }

  const passkeySignup = usePasskeySignup({
    onSuccess: redirectTo,
    onError: (message, kind) => {
      if (kind !== "cancelled") toast.error(message)
      // A retryable wrong-code error leaves verificationRequired non-empty
      // and the hook's own status back at "awaiting-codes" — stay there
      // rather than falling back to the "offer to create a passkey" step.
      if (kind !== "error" || passkeySignup.verificationRequired.length === 0) {
        setStep("passkey-login-failed")
      }
    },
  })

  // WebAuthn deliberately can't tell "no credential for this site" apart
  // from "user declined" (privacy by design) — so login is always attempted
  // first, and any failure falls through to an explicit offer to create a
  // passkey instead, rather than a silent dead end.
  async function tryPasskeyLogin() {
    setStep("passkey-trying-login")
    try {
      const startRes = await fetch("/api/auth/passkey/login/start", { method: "POST" })
      const startBody = (await startRes.json()) as {
        data?: { auth_session: string; authn_params_public_key: unknown }
        error?: string
      }
      if (!startRes.ok || !startBody.data) {
        throw new Error(startBody.error ?? `Could not start passkey sign-in (${startRes.status})`)
      }
      const credential = await startAuthentication({
        optionsJSON: startBody.data.authn_params_public_key as Parameters<
          typeof startAuthentication
        >[0]["optionsJSON"],
      })
      const completeRes = await fetch("/api/auth/passkey/login/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          auth_session: startBody.data.auth_session,
          authn_response: credential,
          return_to: buildReturnTo(),
        }),
      })
      const completeBody = (await completeRes.json()) as { redirect_url?: string; error?: string }
      if (!completeRes.ok || !completeBody.redirect_url) {
        throw new Error(completeBody.error ?? `Could not complete passkey sign-in (${completeRes.status})`)
      }
      redirectTo(completeBody.redirect_url)
    } catch {
      // No passkey registered for this site, cancelled, or unsupported —
      // all indistinguishable at the WebAuthn API level.
      setStep("passkey-login-failed")
    }
  }

  function createPasskey() {
    if (!email) return
    setStep("passkey-signing-up")
    setVerificationCodes({})
    void passkeySignup.start({ email, name, returnTo: buildReturnTo() })
  }

  function submitPasskeyVerificationCodes() {
    void passkeySignup.submitCodes(verificationCodes)
  }

  async function sendOtpCode() {
    if (!email) {
      setStep("otp-need-email")
      return
    }
    setStep("otp-starting")
    try {
      const res = await fetch("/api/auth/otp/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      })
      const body = (await res.json()) as { data?: { auth_session: string }; error?: string }
      if (!res.ok || !body.data) {
        throw new Error(body.error ?? `Could not send code (${res.status})`)
      }
      setOtpAuthSession(body.data.auth_session)
      setStep("otp-sent")
    } catch (err) {
      setStep("idle")
      toast.error(err instanceof Error ? err.message : "Could not send verification code")
    }
  }

  async function verifyOtpCode() {
    if (!otpAuthSession || otpCode.length !== 6) return
    setStep("otp-verifying")
    try {
      const res = await fetch("/api/auth/otp/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ auth_session: otpAuthSession, otp: otpCode, return_to: buildReturnTo() }),
      })
      const body = (await res.json()) as { redirect_url?: string; error?: string }
      if (!res.ok || !body.redirect_url) {
        throw new Error(body.error ?? `Verification failed (${res.status})`)
      }
      redirectTo(body.redirect_url)
    } catch (err) {
      setStep("otp-sent")
      toast.error(err instanceof Error ? err.message : "Could not verify code")
    }
  }

  async function signInWithRedirect() {
    onBeforeRedirect()
    window.location.assign(await withAnonTransferToken(`/auth/login?returnTo=${encodeURIComponent(buildReturnTo())}`))
  }

  if (step === "done") {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        Signing you in…
      </div>
    )
  }

  const passkeyBusy = passkeySignup.status === "starting" || passkeySignup.status === "verifying"
  const busy = step === "passkey-trying-login" || step === "passkey-signing-up" || step === "otp-starting"

  return (
    <div className="bg-card border border-border rounded-lg p-4 space-y-3">
      <p className="text-sm text-muted-foreground">
        You&apos;ll need to sign in before I can place this order — pick whichever&apos;s easiest.
      </p>

      {passkeySignup.status === "awaiting-codes" ? (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            Enter the code{passkeySignup.verificationRequired.length > 1 ? "s" : ""} we sent to confirm your{" "}
            {passkeySignup.verificationRequired.map((id) => IDENTIFIER_LABEL[id]).join(" and ")}.
          </p>
          {passkeySignup.verificationRequired.map((id) => (
            <InputOTP
              key={id}
              maxLength={6}
              value={verificationCodes[id] ?? ""}
              onChange={(value) => setVerificationCodes((prev) => ({ ...prev, [id]: value }))}
              disabled={passkeyBusy}
            >
              <InputOTPGroup>
                <InputOTPSlot index={0} />
                <InputOTPSlot index={1} />
                <InputOTPSlot index={2} />
                <InputOTPSlot index={3} />
                <InputOTPSlot index={4} />
                <InputOTPSlot index={5} />
              </InputOTPGroup>
            </InputOTP>
          ))}
          <div className="flex gap-2">
            <Button
              size="sm"
              onClick={submitPasskeyVerificationCodes}
              disabled={
                passkeyBusy ||
                passkeySignup.verificationRequired.some((id) => (verificationCodes[id] ?? "").length !== 6)
              }
            >
              {passkeyBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Verify and continue"}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                passkeySignup.reset()
                setStep("idle")
              }}
              disabled={passkeyBusy}
            >
              Cancel
            </Button>
          </div>
        </div>
      ) : (
        (step === "passkey-login-failed" || step === "passkey-signing-up") && (
          <div className="flex flex-col gap-2">
            <p className="text-sm text-muted-foreground">
              No passkey found for this site (or it was cancelled). Create one instead?
            </p>
            <Input
              type="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              disabled={step === "passkey-signing-up"}
              autoFocus
            />
            <div className="flex gap-2">
              <Button size="sm" onClick={createPasskey} disabled={!email || step === "passkey-signing-up"}>
                {step === "passkey-signing-up" ? <Loader2 className="h-4 w-4 animate-spin" /> : "Create passkey"}
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => setStep("idle")}
                disabled={step === "passkey-signing-up"}
              >
                Cancel
              </Button>
            </div>
          </div>
        )
      )}

      {step === "otp-need-email" && (
        <div className="flex flex-col gap-2">
          <Input
            type="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoFocus
          />
          <div className="flex gap-2">
            <Button size="sm" onClick={sendOtpCode} disabled={!email}>
              Continue
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setStep("idle")}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {(step === "otp-sent" || step === "otp-verifying") && (
        <div className="flex flex-col gap-3">
          <p className="text-sm text-muted-foreground">
            Enter the code we sent to <span className="font-medium text-foreground">{email}</span>
          </p>
          <InputOTP maxLength={6} value={otpCode} onChange={setOtpCode} disabled={step === "otp-verifying"}>
            <InputOTPGroup>
              <InputOTPSlot index={0} />
              <InputOTPSlot index={1} />
              <InputOTPSlot index={2} />
              <InputOTPSlot index={3} />
              <InputOTPSlot index={4} />
              <InputOTPSlot index={5} />
            </InputOTPGroup>
          </InputOTP>
          <div className="flex items-center gap-2">
            <Button onClick={verifyOtpCode} disabled={otpCode.length !== 6 || step === "otp-verifying"} size="sm">
              {step === "otp-verifying" ? <Loader2 className="h-4 w-4 animate-spin" /> : "Verify and continue"}
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setStep("idle")} disabled={step === "otp-verifying"}>
              Cancel
            </Button>
          </div>
        </div>
      )}

      {(step === "idle" || step === "passkey-trying-login" || step === "otp-starting") && (
        <div className="flex flex-col gap-2">
          <Button onClick={tryPasskeyLogin} disabled={busy} className="gap-2 self-start">
            {step === "passkey-trying-login" ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Fingerprint className="h-4 w-4" />
            )}
            {step === "passkey-trying-login" ? "Checking for a passkey…" : "Sign in with passkey"}
          </Button>
          <Button variant="outline" onClick={sendOtpCode} disabled={busy} className="gap-2 self-start">
            {step === "otp-starting" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
            {step === "otp-starting" ? "Sending code…" : "Email me a code"}
          </Button>
          <Button variant="ghost" onClick={signInWithRedirect} disabled={busy} className="gap-2 self-start">
            <LogIn className="h-4 w-4" />
            Sign in to my account
          </Button>
        </div>
      )}
    </div>
  )
}
