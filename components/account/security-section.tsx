"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { Shield, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import type { AuthenticationMethod } from "@/lib/auth0-myaccount"
import { TotpEnrollmentDialog } from "@/components/account/totp-enrollment-dialog"
import { PasskeyEnrollmentButton } from "@/components/account/passkey-enrollment-button"
import { PhoneEnrollmentDialog } from "@/components/account/phone-enrollment-dialog"
import { PasswordChangeDialog } from "@/components/account/password-change-dialog"
import { PushEnrollmentDialog } from "@/components/account/push-enrollment-dialog"

interface SecuritySectionProps {
  methods: AuthenticationMethod[]
  error?: string | null
}

const TYPE_LABELS: Record<string, string> = {
  totp: "Authenticator app (TOTP)",
  phone: "Phone (SMS)",
  email: "Email",
  push: "Push notification",
  "push-notification": "Push notification",
  webauthn_roaming: "Security key",
  webauthn_platform: "Passkey",
  passkey: "Passkey",
  recovery_code: "Recovery code",
  guardian: "Auth0 Guardian",
  password: "Password",
}

function formatType(type: string): string {
  return TYPE_LABELS[type] ?? type
}

function methodIdentifier(method: AuthenticationMethod): string | null {
  return method.name || method.email || method.phone_number || null
}

export function SecuritySection({ methods, error }: SecuritySectionProps) {
  const router = useRouter()
  const [pendingId, setPendingId] = useState<string | null>(null)

  async function handleRemove(id: string) {
    setPendingId(id)
    try {
      const res = await fetch(
        `/api/account/authentication-methods?id=${encodeURIComponent(id)}`,
        { method: "DELETE" }
      )
      if (!res.ok && res.status !== 204) {
        const body = await res.json().catch(() => ({}))
        throw new Error(body.error || `Failed to remove (${res.status})`)
      }
      toast.success("Authentication method removed")
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not remove method")
    } finally {
      setPendingId(null)
    }
  }

  return (
    <section>
      <div className="flex items-center justify-between gap-4 mb-4 flex-wrap">
        <div className="flex items-center gap-2">
          <Shield className="h-5 w-5 text-muted-foreground" />
          <h2 className="text-xl font-semibold">Security</h2>
        </div>
        {!error && (
          <div className="flex items-center gap-2">
            <PasswordChangeDialog />
            <PasskeyEnrollmentButton />
            <TotpEnrollmentDialog />
            <PhoneEnrollmentDialog />
            <PushEnrollmentDialog />
          </div>
        )}
      </div>

      {error ? (
        <div className="bg-card border border-border rounded-lg p-6">
          <p className="text-sm text-muted-foreground">
            We couldn&apos;t load your authentication methods.
          </p>
          <p className="mt-2 text-xs text-muted-foreground font-mono break-words">
            {error}
          </p>
        </div>
      ) : methods.length === 0 ? (
        <div className="bg-card border border-border rounded-lg p-8 text-center">
          <p className="text-muted-foreground">
            You don&apos;t have any additional authentication methods enrolled yet.
          </p>
          <p className="text-sm text-muted-foreground mt-2">
            Use the buttons above to add a passkey or authenticator app.
          </p>
        </div>
      ) : (
        <div className="bg-card border border-border rounded-lg divide-y divide-border">
          {methods.map((method) => {
            const identifier = methodIdentifier(method)
            const isPending = pendingId === method.id
            return (
              <div
                key={method.id}
                className="flex items-start justify-between gap-4 p-4"
              >
                <div className="min-w-0">
                  <p className="font-medium">{formatType(method.type)}</p>
                  {identifier && (
                    <p className="text-sm text-muted-foreground break-words">
                      {identifier}
                    </p>
                  )}
                  {method.created_at && (
                    <p className="text-xs text-muted-foreground mt-1">
                      Added{" "}
                      {new Date(method.created_at).toLocaleDateString("en-US", {
                        year: "numeric",
                        month: "long",
                        day: "numeric",
                      })}
                    </p>
                  )}
                </div>
                {/* Password isn't removable the same way as a second factor —
                    it's the primary database-connection credential, so this
                    surfaces PasswordChangeDialog above instead of a delete
                    action. */}
                {method.type !== "password" && (
                  <AlertDialog>
                    <AlertDialogTrigger asChild>
                      <Button
                        variant="ghost"
                        size="sm"
                        disabled={isPending}
                        aria-label={`Remove ${formatType(method.type)}`}
                      >
                        {isPending ? (
                          <Spinner className="h-4 w-4" />
                        ) : (
                          <Trash2 className="h-4 w-4" />
                        )}
                      </Button>
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Remove this authentication method?</AlertDialogTitle>
                        <AlertDialogDescription>
                          You&apos;ll no longer be able to use{" "}
                          <span className="font-medium">{formatType(method.type)}</span>
                          {identifier ? ` (${identifier})` : ""} to sign in. If this is
                          your only second factor, removing it may weaken your
                          account&apos;s security.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction onClick={() => handleRemove(method.id)}>
                          Remove
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                )}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
