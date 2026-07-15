"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Phone } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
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
  auth_session?: string
}

const E164_PATTERN = /^\+[1-9]\d{1,14}$/

export function PhoneEnrollmentDialog() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [phoneNumber, setPhoneNumber] = useState("")
  const [channel, setChannel] = useState<"sms" | "voice">("sms")
  const [enrollment, setEnrollment] = useState<EnrollResponse | null>(null)
  const [otpCode, setOtpCode] = useState("")
  const [isSending, setIsSending] = useState(false)
  const [isVerifying, setIsVerifying] = useState(false)

  function reset() {
    setPhoneNumber("")
    setChannel("sms")
    setEnrollment(null)
    setOtpCode("")
    setIsSending(false)
    setIsVerifying(false)
  }

  function handleOpenChange(next: boolean) {
    setOpen(next)
    if (!next) reset()
  }

  async function sendCode() {
    if (!E164_PATTERN.test(phoneNumber)) {
      toast.error("Enter a phone number in international format, e.g. +15551234567")
      return
    }
    setIsSending(true)
    try {
      const res = await fetch("/api/account/authentication-methods", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          type: "phone",
          phone_number: phoneNumber,
          preferred_authentication_method: channel,
        }),
      })
      const body = await res.json()
      if (!res.ok) {
        throw new Error(body.error || `Enrollment failed (${res.status})`)
      }
      setEnrollment(body.data as EnrollResponse)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not send verification code")
    } finally {
      setIsSending(false)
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
      toast.success("Phone number added")
      setOpen(false)
      reset()
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not verify code")
    } finally {
      setIsVerifying(false)
    }
  }

  function changeNumber() {
    setEnrollment(null)
    setOtpCode("")
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm">
          <Phone className="h-4 w-4 mr-2" />
          Add phone number
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a phone number</DialogTitle>
          <DialogDescription>
            {enrollment
              ? "Enter the 6-digit code we sent you."
              : "We'll send a verification code by text or call."}
          </DialogDescription>
        </DialogHeader>

        {!enrollment ? (
          <div className="space-y-4">
            <div>
              <label className="text-sm font-medium mb-2 block">Phone number</label>
              <Input
                type="tel"
                placeholder="+15551234567"
                value={phoneNumber}
                onChange={(e) => setPhoneNumber(e.target.value)}
                disabled={isSending}
              />
            </div>
            <div>
              <label className="text-sm font-medium mb-2 block">Send code via</label>
              <Select value={channel} onValueChange={(value) => setChannel(value as "sms" | "voice")}>
                <SelectTrigger disabled={isSending}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="sms">Text message (SMS)</SelectItem>
                  <SelectItem value="voice">Phone call</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <div>
              <label className="text-sm font-medium mb-2 block">Verification code</label>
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
            <Button type="button" variant="link" className="h-auto p-0" onClick={changeNumber}>
              Change number
            </Button>
          </div>
        )}

        <DialogFooter>
          <DialogClose asChild>
            <Button variant="ghost" disabled={isSending || isVerifying}>
              Cancel
            </Button>
          </DialogClose>
          {!enrollment ? (
            <Button onClick={sendCode} disabled={!phoneNumber || isSending}>
              {isSending ? <Spinner className="h-4 w-4" /> : "Send code"}
            </Button>
          ) : (
            <Button onClick={verify} disabled={otpCode.length !== 6 || isVerifying}>
              {isVerifying ? <Spinner className="h-4 w-4" /> : "Verify and add"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
