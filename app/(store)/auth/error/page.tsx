import Link from "next/link"
import type { Metadata } from "next"
import { AlertCircle } from "lucide-react"
import { Button } from "@/components/ui/button"

export const metadata: Metadata = {
  title: "Sign-in error - MAISON",
}

interface AuthErrorPageProps {
  searchParams: Promise<{
    error?: string
    error_description?: string
    client_id?: string
    connection?: string
    lang?: string
    tracking?: string
  }>
}

export default async function AuthErrorPage({ searchParams }: AuthErrorPageProps) {
  const { error, error_description, tracking } = await searchParams

  return (
    <div className="container mx-auto px-4 py-16 max-w-xl text-center">
      <div className="flex justify-center mb-6">
        <AlertCircle className="h-16 w-16 text-accent" />
      </div>

      <h1 className="text-3xl font-semibold tracking-tight mb-4">
        We couldn&apos;t sign you in
      </h1>

      <p className="text-muted-foreground mb-8">
        Something went wrong while signing you in. Please try again, or contact our
        team if the problem persists.
      </p>

      {(error || error_description || tracking) && (
        <div className="bg-card border border-border rounded-lg p-6 mb-8 text-left">
          <h2 className="font-semibold mb-4">Error details</h2>
          <dl className="space-y-3 text-sm">
            {error && (
              <div className="flex flex-col gap-1">
                <dt className="font-medium text-foreground">Code</dt>
                <dd className="text-muted-foreground break-words">{error}</dd>
              </div>
            )}
            {error_description && (
              <div className="flex flex-col gap-1">
                <dt className="font-medium text-foreground">Description</dt>
                <dd className="text-muted-foreground break-words">
                  {error_description}
                </dd>
              </div>
            )}
            {tracking && (
              <div className="flex flex-col gap-1">
                <dt className="font-medium text-foreground">Reference</dt>
                <dd className="text-muted-foreground font-mono break-all">
                  {tracking}
                </dd>
              </div>
            )}
          </dl>
        </div>
      )}

      <div className="flex flex-col sm:flex-row gap-4 justify-center">
        <Button asChild>
          <Link href="/auth/login">Try signing in again</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/shop">Continue Shopping</Link>
        </Button>
      </div>
    </div>
  )
}
