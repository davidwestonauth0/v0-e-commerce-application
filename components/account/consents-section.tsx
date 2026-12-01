import { ShieldCheck } from "lucide-react"
import type { Consent } from "@/lib/auth0-myaccount"

interface ConsentsSectionProps {
  consents: Consent[]
  error?: string | null
}

// Read-only — the My Account API only exposes GET /consents, no
// delete/revoke operation. Revoking a grant is still a Management API /
// dashboard action, out of scope for this widget.
export function ConsentsSection({ consents, error }: ConsentsSectionProps) {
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
          {consents.map((consent) => (
            <div key={consent.id} className="p-4">
              <div className="flex items-start justify-between gap-4">
                <p className="font-medium break-all">{consent.client_id}</p>
                <span className="text-xs text-muted-foreground shrink-0">
                  Expires {new Date(consent.expires_at).toLocaleDateString("en-GB", {
                    year: "numeric",
                    month: "long",
                    day: "numeric",
                  })}
                </span>
              </div>
              {consent.requested_details.audience && (
                <p className="mt-1 text-xs text-muted-foreground break-all">
                  Audience: {consent.requested_details.audience}
                </p>
              )}
              {consent.requested_details.scope?.length ? (
                <div className="mt-2 flex flex-wrap gap-1">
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
            </div>
          ))}
        </div>
      )}
    </section>
  )
}
