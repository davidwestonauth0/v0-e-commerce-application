"use client"

import { useState } from "react"
import { startRegistration } from "@simplewebauthn/browser"
import { Fingerprint, Loader2, Mail } from "lucide-react"
import { Button } from "@/components/ui/button"
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp"
import { toast } from "sonner"
import { mintAnonymousTransferToken } from "@/lib/anon-session-client"

// Both completion routes below hand back a redirect_url pointing at
// /api/auth/passkey/session, the only place in this flow that actually
// calls Auth0's /authorize — attach the guest's anon_transfer_token here,
// right before navigating, since the server building redirect_url has no
// access to this browser's localStorage. Best-effort: a guest with no
// anonymous session (or a failed mint) still gets a normal redirect.
async function withAnonTransferToken(redirectUrl: string): Promise<string> {
  const token = await mintAnonymousTransferToken()
  if (!token) return redirectUrl
  const url = new URL(redirectUrl, window.location.origin)
  url.searchParams.set("anon_transfer_token", token)
  return url.pathname + "?" + url.searchParams.toString()
}

interface PasskeyStartData {
  auth_session: string
  authn_params_public_key: unknown
}

interface GuestPasskeyPromotionProps {
  email: string
  name?: string
  orderNumber: string
}

type Step = "idle" | "passkey-loading" | "otp-starting" | "otp-sent" | "otp-verifying" | "done"

export function GuestPasskeyPromotion({ email, name, orderNumber }: GuestPasskeyPromotionProps) {
  const [step, setStep] = useState<Step>("idle")
  const [otpAuthSession, setOtpAuthSession] = useState<string | null>(null)
  const [otpCode, setOtpCode] = useState("")

  async function createAccountWithPasskey() {
    setStep("passkey-loading")
    try {
      // Step 1: start passkey registration
      const startRes = await fetch("/api/auth/passkey/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, name }),
      })
      const startBody = (await startRes.json()) as { data?: PasskeyStartData; error?: string }
      if (!startRes.ok || !startBody.data) {
        throw new Error(startBody.error ?? `Registration start failed (${startRes.status})`)
      }

      const { auth_session, authn_params_public_key } = startBody.data

      // Step 2: browser WebAuthn ceremony
      const credential = await startRegistration({
        optionsJSON: authn_params_public_key as Parameters<typeof startRegistration>[0]["optionsJSON"],
      })

      // Step 3: complete registration + get session transfer redirect
      const completeRes = await fetch("/api/auth/passkey/complete", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          auth_session,
          authn_response: credential,
          return_to: "/api/auth/claim-guest-order",
        }),
      })
      const completeBody = (await completeRes.json()) as { redirect_url?: string; error?: string }
      if (!completeRes.ok || !completeBody.redirect_url) {
        throw new Error(completeBody.error ?? `Registration complete failed (${completeRes.status})`)
      }

      setStep("done")
      // Step 4: native-to-web SSO — establish the Auth0 web session
      window.location.assign(await withAnonTransferToken(completeBody.redirect_url))
    } catch (err) {
      setStep("idle")
      const isCancel =
        err instanceof Error &&
        (err.name === "NotAllowedError" || err.name === "AbortError")
      toast.error(
        isCancel
          ? "Passkey cancelled"
          : err instanceof Error
            ? err.message
            : "Could not create account",
      )
    }
  }

  async function sendOtpCode() {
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
        body: JSON.stringify({ auth_session: otpAuthSession, otp: otpCode }),
      })
      const body = (await res.json()) as { redirect_url?: string; error?: string }
      if (!res.ok || !body.redirect_url) {
        throw new Error(body.error ?? `Verification failed (${res.status})`)
      }
      setStep("done")
      window.location.assign(await withAnonTransferToken(body.redirect_url))
    } catch (err) {
      setStep("otp-sent")
      toast.error(err instanceof Error ? err.message : "Could not verify code")
    }
  }

  if (step === "done") {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        Setting up your account…
      </div>
    )
  }

  return (
    <div className="bg-card border border-border rounded-lg p-6">
      <div className="flex items-start gap-4">
        <div className="rounded-full bg-accent/10 p-2 flex-shrink-0">
          <Fingerprint className="h-6 w-6 text-accent" />
        </div>
        <div className="flex-1">
          <h3 className="font-semibold mb-1">Save your details</h3>
          <p className="text-sm text-muted-foreground mb-4">
            Create a MAISON account. Your order&nbsp;
            <span className="font-medium text-foreground">{orderNumber}</span> will be saved
            to your account, and you can track future orders.
          </p>

          {step === "otp-sent" || step === "otp-verifying" ? (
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
                <Button
                  onClick={verifyOtpCode}
                  disabled={otpCode.length !== 6 || step === "otp-verifying"}
                  size="sm"
                >
                  {step === "otp-verifying" ? <Loader2 className="h-4 w-4 animate-spin" /> : "Verify and create account"}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setStep("idle")} disabled={step === "otp-verifying"}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-col gap-2">
              <Button
                onClick={createAccountWithPasskey}
                disabled={step === "passkey-loading" || step === "otp-starting"}
                className="gap-2 self-start"
              >
                {step === "passkey-loading" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Fingerprint className="h-4 w-4" />
                )}
                {step === "passkey-loading" ? "Creating account…" : "Create account with passkey"}
              </Button>
              <Button
                variant="outline"
                onClick={sendOtpCode}
                disabled={step === "passkey-loading" || step === "otp-starting"}
                className="gap-2 self-start"
              >
                {step === "otp-starting" ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Mail className="h-4 w-4" />
                )}
                {step === "otp-starting" ? "Sending code…" : "Or verify your email instead"}
              </Button>
              <a href="/shop" className="text-xs text-muted-foreground hover:text-foreground transition-colors">
                No thanks, continue shopping
              </a>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
