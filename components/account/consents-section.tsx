"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { ShieldCheck, Check, X, Eye, ChevronUp } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Spinner } from "@/components/ui/spinner"
import type {
  Consent,
  ConsentDecision,
  ConsentDecisionResult,
} from "@/lib/auth0-myaccount"

interface ConsentsSectionProps {
  consents: Consent[]
  error?: string | null
}

export function ConsentsSection({ consents: initial, error }: ConsentsSectionProps) {
  const router = useRouter()
  const [consents, setConsents] = useState<Consent[]>(initial)

  // Keyed by consent.id — stores the full Consent fetched from GET /api/account/consents/[id]
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [detailsById, setDetailsById] = useState<Record<string, Consent>>({})
  const [loadingDetailId, setLoadingDetailId] = useState<string | null>(null)

  // Keyed by consent.id — tracks in-flight POST /api/account/consents/[id]/decide calls
  const [decidingById, setDecidingById] = useState<Record<string, ConsentDecision | null>>({})
  // Keyed by consent.id — stores the result ("approved" | "denied") returned by decideConsent
  const [decisionsById, setDecisionsById] = useState<Record<string, "approved" | "denied">>({})

  async function handleToggleDetail(consentId: string) {
    if (expandedId === consentId) {
      setExpandedId(null)
      return
    }

    setExpandedId(consentId)
    setLoadingDetailId(consentId)
    try {
      const res = await fetch(
        `/api/account/consents/${encodeURIComponent(consentId)}`,
        { method: "GET", cache: "no-store" },
      )
      const payload = (await res.json()) as { data?: Consent; error?: string }
      if (!res.ok || !payload.data) {
        throw new Error(payload.error ?? `Failed to load consent (${res.status})`)
      }
      setDetailsById((prev) => ({ ...prev, [consentId]: payload.data! }))
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not load consent details")
    } finally {
      setLoadingDetailId(null)
    }
  }

  async function handleDecide(consentId: string, decision: ConsentDecision) {
    setDecidingById((prev) => ({ ...prev, [consentId]: decision }))
    try {
      const res = await fetch(
        `/api/account/consents/${encodeURIComponent(consentId)}/decide`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ decision }),
        },
      )
      const payload = (await res.json()) as {
        data?: ConsentDecisionResult
        error?: string
      }
      if (!res.ok || !payload.data) {
        throw new Error(
          payload.error ?? `Failed to ${decision} consent (${res.status})`,
        )
      }

      const resultingStatus =
        payload.data.status ?? (decision === "approve" ? "approved" : "denied")
      setDecisionsById((prev) => ({ ...prev, [consentId]: resultingStatus }))

      toast.success(
        decision === "approve" ? "Consent approved" : "Consent rejected",
      )

      const listRes = await fetch("/api/account/consents", { cache: "no-store" })
      if (listRes.ok) {
        const listPayload = (await listRes.json()) as { data?: Consent[] }
        if (Array.isArray(listPayload.data)) {
          setConsents(listPayload.data)
        }
      }
      router.refresh()
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not submit consent decision")
    } finally {
      setDecidingById((prev) => ({ ...prev, [consentId]: null }))
    }
  }

  return (
    <section>
      <div className="flex items-center gap-2 mb-4">
        <ShieldCheck className="h-5 w-5 text-muted-foreground" />
        <h2 className="text-xl font-semibold">Consents</h2>
      </div>

      {error ? (
        <div className="bg-card border border-border rounded-lg p-6">
          <p className="text-sm text-muted-foreground">We couldn&apos;t load your consents.</p>
          <p className="mt-2 text-xs text-muted-foreground font-mono break-words">{error}</p>
        </div>
      ) : consents.length === 0 ? (
        <div className="bg-card border border-border rounded-lg p-8 text-center">
          <p className="text-muted-foreground">You haven&apos;t granted any active consents.</p>
        </div>
      ) : (
        <div className="bg-card border border-border rounded-lg divide-y divide-border">
          {consents.map((consent) => {
            const isExpanded = expandedId === consent.id
            const detail = detailsById[consent.id] ?? consent
            const isLoadingDetail = loadingDetailId === consent.id
            const deciding = decidingById[consent.id] ?? null
            const decidedStatus = decisionsById[consent.id]

            return (
              <div key={consent.id} className="p-4 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div className="space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium break-all">{consent.client_id}</p>
                      {decidedStatus && (
                        <Badge
                          variant={decidedStatus === "approved" ? "default" : "destructive"}
                        >
                          {decidedStatus === "approved" ? "Approved" : "Rejected"}
                        </Badge>
                      )}
                    </div>
                    <p className="text-xs font-mono text-muted-foreground break-all">
                      ID: {consent.id}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs text-muted-foreground shrink-0 mr-1">
                      Expires{" "}
                      {new Date(consent.expires_at).toLocaleDateString("en-GB", {
                        year: "numeric",
                        month: "long",
                        day: "numeric",
                      })}
                    </span>

                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      onClick={() => handleToggleDetail(consent.id)}
                    >
                      {isExpanded ? (
                        <>
                          <ChevronUp className="h-3.5 w-3.5 mr-1" />
                          Hide details
                        </>
                      ) : (
                        <>
                          <Eye className="h-3.5 w-3.5 mr-1" />
                          View details
                        </>
                      )}
                    </Button>

                    <Button
                      type="button"
                      size="sm"
                      disabled={Boolean(deciding)}
                      onClick={() => handleDecide(consent.id, "approve")}
                    >
                      {deciding === "approve" ? (
                        <Spinner className="h-3.5 w-3.5 mr-1" />
                      ) : (
                        <Check className="h-3.5 w-3.5 mr-1" />
                      )}
                      Approve
                    </Button>

                    <Button
                      type="button"
                      variant="destructive"
                      size="sm"
                      disabled={Boolean(deciding)}
                      onClick={() => handleDecide(consent.id, "deny")}
                    >
                      {deciding === "deny" ? (
                        <Spinner className="h-3.5 w-3.5 mr-1" />
                      ) : (
                        <X className="h-3.5 w-3.5 mr-1" />
                      )}
                      Reject
                    </Button>
                  </div>
                </div>

                {consent.requested_details.binding_message && (
                  <p className="text-sm text-foreground">
                    <span className="text-muted-foreground">Binding message: </span>
                    <span className="font-medium">
                      {consent.requested_details.binding_message}
                    </span>
                  </p>
                )}

                {consent.requested_details.audience && (
                  <p className="text-xs text-muted-foreground break-all">
                    Audience: {consent.requested_details.audience}
                  </p>
                )}

                {consent.requested_details.scope?.length ? (
                  <div className="flex flex-wrap gap-1">
                    {consent.requested_details.scope.map((scope) => (
                      <span
                        key={scope}
                        className="inline-flex items-center rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground"
                      >
                        {scope}
                      </span>
                    ))}
                  </div>
                ) : null}

                {/* Expanded Consent Detail View (GET /me/v1/consents/{consent_id}) */}
                {isExpanded && (
                  <div className="mt-3 rounded-md border border-border bg-muted/30 p-4 space-y-3 text-xs">
                    {isLoadingDetail ? (
                      <div className="flex items-center gap-2 text-muted-foreground py-2">
                        <Spinner className="h-4 w-4" />
                        <span>Loading consent details from GET /consents/{consent.id}...</span>
                      </div>
                    ) : (
                      <>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <div>
                            <span className="text-muted-foreground">Consent ID: </span>
                            <span className="font-mono">{detail.id}</span>
                          </div>
                          <div>
                            <span className="text-muted-foreground">Client ID: </span>
                            <span className="font-mono">{detail.client_id}</span>
                          </div>
                          <div>
                            <span className="text-muted-foreground">Created: </span>
                            <span>
                              {new Date(detail.created_at).toLocaleString("en-GB")}
                            </span>
                          </div>
                          <div>
                            <span className="text-muted-foreground">Expires: </span>
                            <span>
                              {new Date(detail.expires_at).toLocaleString("en-GB")}
                            </span>
                          </div>
                          {detail.requested_details.binding_message && (
                            <div className="sm:col-span-2">
                              <span className="text-muted-foreground">Binding message: </span>
                              <span className="font-medium">
                                {detail.requested_details.binding_message}
                              </span>
                            </div>
                          )}
                          {detail.challenge && (
                            <div className="sm:col-span-2 break-all">
                              <span className="text-muted-foreground">MFA Challenge: </span>
                              <span className="font-mono">{detail.challenge}</span>
                            </div>
                          )}
                        </div>

                        {detail.requested_details.authorization_details &&
                          detail.requested_details.authorization_details.length > 0 && (
                            <div className="space-y-2 pt-2 border-t border-border">
                              <p className="font-semibold uppercase tracking-wide text-[11px] text-muted-foreground">
                                Rich Authorization Details (RFC 9396)
                              </p>
                              {detail.requested_details.authorization_details.map(
                                (rar, idx) => (
                                  <pre
                                    key={idx}
                                    className="overflow-x-auto rounded border border-border bg-background p-2.5 font-mono text-[11px]"
                                  >
                                    {JSON.stringify(rar, null, 2)}
                                  </pre>
                                ),
                              )}
                            </div>
                          )}

                        <details className="pt-1">
                          <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
                            Raw GET /consents/{detail.id} response
                          </summary>
                          <pre className="mt-2 overflow-x-auto rounded border border-border bg-background p-2.5 font-mono text-[11px]">
                            {JSON.stringify(detail, null, 2)}
                          </pre>
                        </details>
                      </>
                    )}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}
    </section>
  )
}
