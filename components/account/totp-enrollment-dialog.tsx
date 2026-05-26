"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { QRCodeSVG } from "qrcode.react"
import { Copy, Check, KeyRound } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Input } from "@/components/ui/input"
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
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
} from "@/components/ui/input-otp"

interface EnrollResponse {
  id: string
  type: string
  barcode_uri?: string
  secret?: string
  auth_session?: string
}

export function TotpEnrollmentDialog() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [enrollment, setEnrollment] = useState<EnrollResponse | null>(null)
  const [otpCode, setOtpCode] = useState("")
  const [isStarting, setIsStarting] = useState(false)
  const [isVerifying, setIsVerifying] = useState(false)
  const [secretCopied, setSecretCopied] = useState(false)

  function reset() {
    setEnrollment(null)
    setOtpCode("")
    setIsStarting(false)
    setIsVerifying(false)
    setSecretCopied(false)
  }

  function handleOpenChange(next: boolean) {
    setOpen(next)
    if (!next) reset()
  }

  async function start() {
    setIsStarting(true)
    try {
      const res = await fetch("/api/account/authentication-methods", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ type: "totp" }),
      })
      const body = await res.json()
      if (!res.ok) {
        throw new Error(body.error || `Enrollment failed (${res.status})`)
      }
      setEnrollment(body.data as EnrollResponse)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not start enrollment")
    } finally {
      setIsStarting(false)
    }
  }

  async function verify() {
    if (!enrollment || otpCode.length !== 6) return
    setIsVerifying(true)
    try {
      const res = await fetch(
        `/api/account/authentication-methods/${encodeURIComponent(enrollment.id)}/verify`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            otp_code: otpCode,
            ...(enrollment.auth_session ? { auth_session: enrollment.auth_session } : {}),
          }),
        },
      )
      if (!res.ok && res.status !== 204) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error || `Verification failed (${res.status})`)
      }
      toast.success("Authenticator app added")
      setOpen(false)
      reset()
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not verify code")
    } finally {
      setIsVerifying(false)
    }
  }

  async function copySecret() {
    if (!enrollment?.secret) return
    await navigator.clipboard.writeText(enrollment.secret)
    setSecretCopied(true)
    setTimeout(() => setSecretCopied(false), 2000)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" onClick={() => start()}>
          <KeyRound className="h-4 w-4 mr-2" />
          Add authenticator app
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add an authenticator app</DialogTitle>
          <DialogDescription>
            Scan the QR code with Google Authenticator, 1Password, or any TOTP
            app, then enter the 6-digit code it shows.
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

            {enrollment.secret && (
              <div>
                <label className="text-xs text-muted-foreground mb-1 block">
                  Or enter this secret manually
                </label>
                <div className="flex gap-2">
                  <Input
                    readOnly
                    value={enrollment.secret}
                    className="font-mono text-xs"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    onClick={copySecret}
                    aria-label="Copy secret"
                  >
                    {secretCopied ? (
                      <Check className="h-4 w-4" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                  </Button>
                </div>
              </div>
            )}

            <div>
              <label className="text-sm font-medium mb-2 block">
                Verification code
              </label>
              <InputOTP
                maxLength={6}
                value={otpCode}
                onChange={setOtpCode}
                disabled={isVerifying}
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
          </div>
        )}

        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost" disabled={isVerifying}>
              Cancel
            </Button>
          </DialogClose>
          <Button
            onClick={verify}
            disabled={!enrollment || otpCode.length !== 6 || isVerifying}
          >
            {isVerifying ? <Spinner className="h-4 w-4" /> : "Verify and add"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
