"use client"

import { useEffect } from "react"

// Target for the Token Vault popup flow. After Auth0 completes the connected-
// account OAuth and redirects here, this page closes itself so the parent
// window's polling loop (TokenVaultConsentPopup) detects closure and resumes
// the agent tool.
export default function ClosePage() {
  useEffect(() => {
    window.close()
  }, [])

  return (
    <p className="p-4 text-sm text-muted-foreground">
      Connected. You can close this window.
    </p>
  )
}
