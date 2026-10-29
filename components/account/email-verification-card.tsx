"use client"

import { useState } from "react"
import { Mail, Loader2, ShieldAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp"
import { toast } from "sonner"

interface EmailVerificationCardProps {
  email: string
}

type Step = "idle" | "otp-starting" | "otp-sent" | "otp-verifying"

export function EmailVerificationCard({ email }: EmailVerificationCardProps) {
  const [step, setStep] = useState<Step>("idle")
  const [otpAuthSession, setOtpAuthSession] = useState<string | null>(null)
  const [otpCode, setOtpCode] = useState("")

  async function sendOtpCode() {
    setStep("otp-starting")
    try {
      const res = await fetch("/api/auth/otp/start", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        // This proves the already-signed-in user's own email — never create
        // a separate account for it.
        body: JSON.stringify({ email, allow_signup: false }),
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
        body: JSON.stringify({
          auth_session: otpAuthSession,
          otp: otpCode,
          return_to: "/account?email_verified=1",
        }),
      })
      const body = (await res.json()) as { redirect_url?: string; error?: string }
      if (!res.ok || !body.redirect_url) {
        throw new Error(body.error ?? `Verification failed (${res.status})`)
      }
      window.location.assign(body.redirect_url)
    } catch (err) {
      setStep("otp-sent")
      toast.error(err instanceof Error ? err.message : "Could not verify code")
    }
  }

  return (
    <div className="bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 rounded-lg p-6">
      <div className="flex items-start gap-4">
        <div className="rounded-full bg-amber-100 dark:bg-amber-900/50 p-2 flex-shrink-0">
          <ShieldAlert className="h-5 w-5 text-amber-700 dark:text-amber-400" />
        </div>
        <div className="flex-1">
          <h3 className="font-semibold mb-1">Verify your email</h3>
          <p className="text-sm text-amber-900/80 dark:text-amber-100/80 mb-4">
            <span className="font-medium">{email}</span> hasn&apos;t been verified yet.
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
                  {step === "otp-verifying" ? <Loader2 className="h-4 w-4 animate-spin" /> : "Verify"}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => setStep("idle")} disabled={step === "otp-verifying"}>
                  Cancel
                </Button>
              </div>
            </div>
          ) : (
            <Button
              onClick={sendOtpCode}
              disabled={step === "otp-starting"}
              size="sm"
              className="gap-2"
            >
              {step === "otp-starting" ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
              {step === "otp-starting" ? "Sending code…" : "Send verification code"}
            </Button>
          )}
        </div>
      </div>
    </div>
  )
}
