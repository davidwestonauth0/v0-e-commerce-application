"use client"

import { useState } from "react"
import { decodeJwt } from "jose"
import { Copy, Check } from "lucide-react"

// Shared by GuestSessionDebug and AuthenticatedSessionDebug — both render a
// labeled token value with a jwt.io link and a copy-to-clipboard button, and
// previously duplicated isJwt/jwtIoUrl/truncate identically. Centralized
// here instead of adding a third copy.

// Auth0's /anonymous/token session_token isn't documented as a JWT (it's
// described as an opaque continuation token) — guard the decode rather than
// assume, so a format change here just hides the jwt.io link instead of
// throwing.
export function isJwt(value: string): boolean {
  try {
    decodeJwt(value)
    return true
  } catch {
    return false
  }
}

// jwt.io now expects the token in the URL fragment, not the query string —
// a bare ?token= redirects to #token= with a "use_hash" warning banner
// (confirmed live). The fragment never leaves the browser (no server logs,
// no Referer header), which is presumably why.
export function jwtIoUrl(token: string): string {
  return `https://jwt.io/#token=${encodeURIComponent(token)}`
}

export function truncate(value: string, length = 24): string {
  return value.length > length ? `${value.slice(0, length)}…` : value
}

function CopyButton({ value, className }: { value: string; className?: string }) {
  const [copied, setCopied] = useState(false)

  async function copy() {
    try {
      await navigator.clipboard.writeText(value)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch {
      // Clipboard API unavailable (non-HTTPS, older browser, permissions) —
      // the raw value is still visible/selectable right next to this button.
    }
  }

  return (
    <button
      type="button"
      onClick={copy}
      aria-label="Copy token to clipboard"
      title="Copy token"
      className={`inline-flex items-center ${className ?? ""}`}
    >
      {copied ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
    </button>
  )
}

// Renders a truncated token value with a copy-to-clipboard icon button and,
// when the value decodes as a JWT, a jwt.io link. Pass the full, untruncated
// token — truncation for display happens internally.
export function TokenValue({
  token,
  truncateLength = 48,
  linkClassName,
  copyClassName,
}: {
  token: string
  truncateLength?: number
  linkClassName?: string
  copyClassName?: string
}) {
  return (
    <>
      {truncate(token, truncateLength)}
      <CopyButton value={token} className={`ml-2 ${copyClassName ?? ""}`} />
      {isJwt(token) && (
        <a
          href={jwtIoUrl(token)}
          target="_blank"
          rel="noopener noreferrer"
          className={`ml-2 underline ${linkClassName ?? ""}`}
        >
          jwt.io ↗
        </a>
      )}
    </>
  )
}
