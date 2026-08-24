"use client"

import { useState, useTransition } from "react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import { searchUsers, startImpersonation } from "@/app/admin/impersonate/actions"
import type { ManagementUserSummary } from "@/lib/auth0-management"

export function ImpersonateSearch() {
  const [email, setEmail] = useState("")
  const [results, setResults] = useState<ManagementUserSummary[]>([])
  const [error, setError] = useState<string | null>(null)
  const [isSearching, startSearch] = useTransition()
  const [isImpersonating, startImpersonate] = useTransition()

  function handleSearch() {
    setError(null)
    startSearch(async () => {
      const result = await searchUsers(email)
      if (result.ok) {
        setResults(result.users)
      } else {
        setError(result.error)
        setResults([])
      }
    })
  }

  function handleImpersonate(userId: string) {
    setError(null)
    startImpersonate(async () => {
      const result = await startImpersonation(userId)
      if (result.ok) {
        // Hard navigation, not router.push — this URL bounces through
        // Auth0's own domain (logout, then login/authorize) and needs
        // cookies to actually take effect along the way.
        window.location.assign(result.redirectUrl)
        return
      }
      setError(result.error)
    })
  }

  return (
    <div className="space-y-4">
      <div className="flex gap-2">
        <Input
          type="email"
          placeholder="customer@example.com"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") handleSearch()
          }}
        />
        <Button onClick={handleSearch} disabled={isSearching || !email}>
          {isSearching ? "Searching…" : "Search"}
        </Button>
      </div>
      {error && <p className="text-sm text-destructive">{error}</p>}
      {results.length > 0 && (
        <ul className="space-y-2">
          {results.map((user) => (
            <li
              key={user.user_id}
              className="flex items-center justify-between border border-border rounded-lg p-3"
            >
              <div>
                <p className="font-medium">{user.name || user.email}</p>
                <p className="text-sm text-muted-foreground">{user.email}</p>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={isImpersonating}
                onClick={() => handleImpersonate(user.user_id)}
              >
                Log in as this user
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
