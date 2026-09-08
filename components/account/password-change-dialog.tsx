"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { KeyRound } from "lucide-react"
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
import type { PasswordPolicy } from "@/lib/auth0-myaccount"

interface EnrollResponse {
  id: string
  type: string
  auth_session?: string
  policy?: PasswordPolicy
}

function describePolicy(policy: PasswordPolicy | undefined): string | null {
  if (!policy) return null
  const parts: string[] = []
  const minLength = policy.complexity?.min_length
  if (minLength) parts.push(`At least ${minLength} characters`)
  const types = policy.complexity?.character_types
  if (types?.length) {
    const rule = policy.complexity?.character_type_rule === "all" ? "all of" : "a mix of"
    parts.push(`${rule}: ${types.join(", ")}`)
  }
  if (policy.history?.active && policy.history.size) {
    parts.push(`Can't reuse your last ${policy.history.size} passwords`)
  }
  return parts.length ? parts.join(" · ") : null
}

export function PasswordChangeDialog() {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [enrollment, setEnrollment] = useState<EnrollResponse | null>(null)
  const [newPassword, setNewPassword] = useState("")
  const [confirmPassword, setConfirmPassword] = useState("")
  const [isStarting, setIsStarting] = useState(false)
  const [isVerifying, setIsVerifying] = useState(false)

  function reset() {
    setEnrollment(null)
    setNewPassword("")
    setConfirmPassword("")
    setIsStarting(false)
    setIsVerifying(false)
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
        body: JSON.stringify({ type: "password" }),
      })
      const body = await res.json()
      if (!res.ok) {
        throw new Error(body.error || `Could not start password change (${res.status})`)
      }
      setEnrollment(body.data as EnrollResponse)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not start password change")
    } finally {
      setIsStarting(false)
    }
  }

  async function verify() {
    if (!enrollment) return
    if (!newPassword || newPassword !== confirmPassword) {
      toast.error("Passwords don't match")
      return
    }
    setIsVerifying(true)
    try {
      const res = await fetch(
        `/api/account/authentication-methods/${encodeURIComponent(enrollment.id)}/verify`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            new_password: newPassword,
            ...(enrollment.auth_session ? { auth_session: enrollment.auth_session } : {}),
          }),
        },
      )
      if (!res.ok && res.status !== 204) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error || `Password change failed (${res.status})`)
      }
      toast.success("Password updated")
      setOpen(false)
      reset()
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not update password")
    } finally {
      setIsVerifying(false)
    }
  }

  const policyHint = describePolicy(enrollment?.policy)

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogTrigger asChild>
        <Button variant="outline" size="sm" onClick={() => start()}>
          <KeyRound className="h-4 w-4 mr-2" />
          Change password
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Change your password</DialogTitle>
          <DialogDescription>
            Enter a new password for your account.
          </DialogDescription>
        </DialogHeader>

        {isStarting || !enrollment ? (
          <div className="flex items-center justify-center py-12">
            <Spinner className="h-6 w-6" />
          </div>
        ) : (
          <div className="space-y-4">
            {policyHint && (
              <p className="text-xs text-muted-foreground">{policyHint}</p>
            )}
            <div>
              <label className="text-sm font-medium mb-2 block">New password</label>
              <Input
                type="password"
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                disabled={isVerifying}
              />
            </div>
            <div>
              <label className="text-sm font-medium mb-2 block">Confirm new password</label>
              <Input
                type="password"
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                disabled={isVerifying}
              />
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
            disabled={!enrollment || !newPassword || !confirmPassword || isVerifying}
          >
            {isVerifying ? <Spinner className="h-4 w-4" /> : "Update password"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
