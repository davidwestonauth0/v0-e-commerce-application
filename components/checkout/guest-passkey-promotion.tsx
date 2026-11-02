"use client"

import { useState } from "react"
import { Fingerprint, Loader2, Mail } from "lucide-react"
import { Button } from "@/components/ui/button"
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp"
import { toast } from "sonner"
import { withAnonTransferToken } from "@/lib/anon-session-client"
import { usePasskeySignup, type PasskeySignupIdentifier } from "@/hooks/use-passkey-signup"

// The passkey completion route hands back a redirect_url pointing at
// /api/auth/passkey/session, the only place in this flow that actually
// calls Auth0's /authorize — withAnonTransferToken attaches the guest's
// anon_transfer_token here, right before navigating, since the server
// building redirect_url has no access to this browser's localStorage.

interface GuestPasskeyPromotionProps {
  email: string
  name?: string
  orderNumber: string
}

type Step = "idle" | "otp-starting" | "otp-sent" | "otp-verifying" | "done"

const IDENTIFIER_LABEL: Record<PasskeySignupIdentifier, string> = { email: "email", phone: "phone" }

export function GuestPasskeyPromotion({ email, name, orderNumber }: GuestPasskeyPromotionProps) {
  const [step, setStep] = useState<Step>("idle")
  const [otpAuthSession, setOtpAuthSession] = useState<string | null>(null)
  const [otpCode, setOtpCode] = useState("")
  const [verificationCodes, setVerificationCodes] = useState<Partial<Record<PasskeySignupIdentifier, string>>>({})

  const passkey = usePasskeySignup({
    onSuccess: async (redirectUrl) => {
      window.location.assign(await withAnonTransferToken(redirectUrl))
    },
    onError: (message, kind) => {
      if (kind !== "cancelled") toast.error(message)
    },
  })

  function createAccountWithPasskey() {
    setVerificationCodes({})
    void passkey.start({ email, name, returnTo: "/api/auth/claim-guest-order" })
  }

  function submitVerificationCodes() {
    void passkey.submitCodes(verificationCodes)
  }

  async function sendOtpCode() {
    setStep("otp-starting")
    try {
      const res = await fetch("/api/auth/otp/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // Post-checkout account creation — an unrecognized email becomes a
        // new account, same as the passkey path above.
        body: JSON.stringify({ email, allow_signup: true }),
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

  if (step === "done" || passkey.status === "done") {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        Setting up your account…
      </div>
    )
  }

  const passkeyBusy = passkey.status === "starting" || passkey.status === "verifying"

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

          {passkey.status === "awaiting-codes" ? (
            <div className="flex flex-col gap-3">
              <p className="text-sm text-muted-foreground">
                Enter the code{passkey.verificationRequired.length > 1 ? "s" : ""} we sent to confirm your{" "}
                {passkey.verificationRequired.map((id) => IDENTIFIER_LABEL[id]).join(" and ")}.
              </p>
              {passkey.verificationRequired.map((id) => (
                <div key={id} className="flex flex-col gap-1.5">
                  <InputOTP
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
                </div>
              ))}
              <div className="flex items-center gap-2">
                <Button
                  onClick={submitVerificationCodes}
                  disabled={
                    passkeyBusy ||
                    passkey.verificationRequired.some((id) => (verificationCodes[id] ?? "").length !== 6)
                  }
                  size="sm"
                >
                  {passkeyBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : "Verify and create account"}
                </Button>
                <Button variant="ghost" size="sm" onClick={passkey.reset} disabled={passkeyBusy}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : step === "otp-sent" || step === "otp-verifying" ? (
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
                disabled={passkeyBusy || step === "otp-starting"}
                className="gap-2 self-start"
              >
                {passkeyBusy ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Fingerprint className="h-4 w-4" />
                )}
                {passkeyBusy ? "Creating account…" : "Create account with passkey"}
              </Button>
              <Button
                variant="outline"
                onClick={sendOtpCode}
                disabled={passkeyBusy || step === "otp-starting"}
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
