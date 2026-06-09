"use client"

import { useEffect, useState } from "react"
import { useRouter, useSearchParams } from "next/navigation"
import { Link2, Unlink } from "lucide-react"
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
import type {
  ConnectedAccountsConnection,
  ConnectedAccount,
} from "@/lib/auth0-myaccount"

// Maps Auth0 strategy names to friendly display labels.
const STRATEGY_LABELS: Record<string, string> = {
  "google-oauth2": "Google",
  github: "GitHub",
  twitter: "Twitter / X",
  facebook: "Facebook",
  linkedin: "LinkedIn",
  microsoft: "Microsoft",
  apple: "Apple",
  dropbox: "Dropbox",
  salesforce: "Salesforce",
  slack: "Slack",
  spotify: "Spotify",
  box: "Box",
  instagram: "Instagram",
}

function friendlyName(connection: ConnectedAccountsConnection): string {
  return (
    STRATEGY_LABELS[connection.strategy] ??
    STRATEGY_LABELS[connection.name] ??
    connection.name
      .replace(/-/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase())
  )
}

interface ConnectedAccountsSectionProps {
  connections: ConnectedAccountsConnection[]
  accounts: ConnectedAccount[]
  error?: string | null
}

export function ConnectedAccountsSection({
  connections,
  accounts: initialAccounts,
  error,
}: ConnectedAccountsSectionProps) {
  const router = useRouter()
  const searchParams = useSearchParams()
  const [accounts, setAccounts] = useState<ConnectedAccount[]>(initialAccounts)
  const [connecting, setConnecting] = useState<string | null>(null)
  const [disconnecting, setDisconnecting] = useState<string | null>(null)

  // Show toast and clean up query params after an OAuth redirect.
  useEffect(() => {
    const connected = searchParams.get("ca_connected")
    const caError = searchParams.get("ca_error")
    if (!connected && !caError) return

    if (connected) {
      const label =
        STRATEGY_LABELS[connected] ??
        connected.replace(/-/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
      toast.success(`${label} connected`)
    }
    if (caError) {
      toast.error(`Could not connect account: ${caError}`)
    }

    // Strip the params from the URL without a navigation.
    const url = new URL(window.location.href)
    url.searchParams.delete("ca_connected")
    url.searchParams.delete("ca_error")
    window.history.replaceState(null, "", url.toString())
  }, [searchParams])

  async function handleConnect(connectionName: string) {
    setConnecting(connectionName)
    try {
      const res = await fetch("/api/account/connected-accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ connection: connectionName }),
      })
      const body = (await res.json()) as { connect_uri?: string; error?: string }
      if (!res.ok || !body.connect_uri) {
        throw new Error(body.error ?? `Failed to initiate connect (${res.status})`)
      }
      // Full-page navigation to the OAuth provider.
      window.location.href = body.connect_uri
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not connect account")
      setConnecting(null)
    }
    // Don't clear connecting — the page navigates away on success.
  }

  async function handleDisconnect(accountId: string) {
    setDisconnecting(accountId)
    try {
      const res = await fetch(
        `/api/account/connected-accounts/${encodeURIComponent(accountId)}`,
        { method: "DELETE" },
      )
      if (!res.ok && res.status !== 204) {
        const body = (await res.json().catch(() => ({}))) as { error?: string }
        throw new Error(body.error ?? `Failed to disconnect (${res.status})`)
      }
      setAccounts((prev) => prev.filter((a) => a.id !== accountId))
      toast.success("Account disconnected")
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not disconnect account")
    } finally {
      setDisconnecting(null)
    }
  }

  // Index current accounts by connection name for quick lookup.
  const accountsByConnection = new Map<string, ConnectedAccount[]>()
  for (const account of accounts) {
    const list = accountsByConnection.get(account.connection) ?? []
    list.push(account)
    accountsByConnection.set(account.connection, list)
  }

  return (
    <section>
      <div className="flex items-center gap-2 mb-4">
        <Link2 className="h-5 w-5 text-muted-foreground" />
        <h2 className="text-xl font-semibold">Connected Accounts</h2>
      </div>

      {error ? (
        <div className="bg-card border border-border rounded-lg p-6">
          <p className="text-sm text-muted-foreground">
            We couldn&apos;t load your connected accounts.
          </p>
          <p className="mt-2 text-xs text-muted-foreground font-mono break-words">{error}</p>
        </div>
      ) : connections.length === 0 ? (
        <div className="bg-card border border-border rounded-lg p-8 text-center">
          <p className="text-muted-foreground">
            No external connections are configured on this tenant.
          </p>
        </div>
      ) : (
        <div className="bg-card border border-border rounded-lg divide-y divide-border">
          {connections.map((conn) => {
            const label = friendlyName(conn)
            const connected = accountsByConnection.get(conn.name) ?? []
            const isConnecting = connecting === conn.name

            return (
              <div key={conn.name} className="flex items-start justify-between gap-4 p-4">
                <div className="min-w-0">
                  <p className="font-medium">{label}</p>
                  {connected.length > 0 ? (
                    <div className="mt-1 space-y-1">
                      {connected.map((account) => (
                        <div key={account.id} className="flex items-center gap-2">
                          <span className="inline-flex items-center rounded-full bg-green-100 px-2 py-0.5 text-xs font-medium text-green-800">
                            Connected
                          </span>
                          {account.created_at && (
                            <span className="text-xs text-muted-foreground">
                              since{" "}
                              {new Date(account.created_at).toLocaleDateString("en-GB", {
                                year: "numeric",
                                month: "long",
                                day: "numeric",
                              })}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-sm text-muted-foreground mt-0.5">Not connected</p>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {connected.length === 0 ? (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => handleConnect(conn.name)}
                      disabled={isConnecting}
                    >
                      {isConnecting ? (
                        <Spinner className="h-4 w-4 mr-2" />
                      ) : (
                        <Link2 className="h-4 w-4 mr-2" />
                      )}
                      Connect
                    </Button>
                  ) : (
                    connected.map((account) => {
                      const isPending = disconnecting === account.id
                      return (
                        <AlertDialog key={account.id}>
                          <AlertDialogTrigger asChild>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={isPending}
                              aria-label={`Disconnect ${label}`}
                            >
                              {isPending ? (
                                <Spinner className="h-4 w-4" />
                              ) : (
                                <Unlink className="h-4 w-4" />
                              )}
                            </Button>
                          </AlertDialogTrigger>
                          <AlertDialogContent>
                            <AlertDialogHeader>
                              <AlertDialogTitle>
                                Disconnect {label}?
                              </AlertDialogTitle>
                              <AlertDialogDescription>
                                This removes the stored tokens from Auth0&apos;s Token
                                Vault. It does not revoke the tokens at {label} itself
                                — you may need to do that separately in your {label}{" "}
                                account settings.
                              </AlertDialogDescription>
                            </AlertDialogHeader>
                            <AlertDialogFooter>
                              <AlertDialogCancel>Cancel</AlertDialogCancel>
                              <AlertDialogAction
                                onClick={() => handleDisconnect(account.id)}
                              >
                                Disconnect
                              </AlertDialogAction>
                            </AlertDialogFooter>
                          </AlertDialogContent>
                        </AlertDialog>
                      )
                    })
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
