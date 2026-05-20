import Link from "next/link"
import type { Metadata } from "next"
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
    <div className="container mx-auto px-4 py-16">
      <div className="max-w-xl mx-auto text-center">
        <h1 className="text-3xl font-semibold mb-3">Sign-in error</h1>
        <p className="text-muted-foreground mb-6">
          We couldn&apos;t complete your sign-in. Please try again, or contact support if
          the problem persists.
        </p>

        {(error || error_description || tracking) && (
          <div className="bg-card border border-border rounded-lg p-6 mb-6 text-left space-y-3">
            {error && (
              <div>
                <p className="text-sm font-semibold">Error</p>
                <p className="text-sm text-muted-foreground break-words">{error}</p>
              </div>
            )}
            {error_description && (
              <div>
                <p className="text-sm font-semibold">Details</p>
                <p className="text-sm text-muted-foreground break-words">
                  {error_description}
                </p>
              </div>
            )}
            {tracking && (
              <div>
                <p className="text-sm font-semibold">Reference</p>
                <p className="text-sm text-muted-foreground font-mono break-all">
                  {tracking}
                </p>
              </div>
            )}
          </div>
        )}

        <div className="flex items-center justify-center gap-3">
          <Button asChild>
            <Link href="/auth/login">Try again</Link>
          </Button>
          <Button asChild variant="outline">
            <Link href="/">Go home</Link>
          </Button>
        </div>
      </div>
    </div>
  )
}
