"use client"

import { useEffect, useState } from "react"
import { poppy } from "@auth0/nextjs-auth0"
import type { PoppyContext } from "@auth0/nextjs-auth0/types"

// Visible-when-present widget showing who's actually driving the browser —
// a human, a guest Personal Agent, or a signed-in Personal Agent — via the
// SDK's own /auth/poppy-context route (poppy singleton from
// @auth0/nextjs-auth0, see lib/auth0.ts's poppy.config option). 404s (Poppy
// not enabled) are swallowed silently so this is a no-op if the option is
// ever turned off.
//
// Hidden entirely unless NEXT_PUBLIC_SHOW_DEBUG_WIDGETS is unset or "true" —
// same convention as the other components/store/*-debug.tsx widgets.
const SHOW_DEBUG_WIDGETS = process.env.NEXT_PUBLIC_SHOW_DEBUG_WIDGETS !== "false"

export function PoppyContextDebug() {
  const [context, setContext] = useState<PoppyContext | null>(null)

  useEffect(() => {
    if (!SHOW_DEBUG_WIDGETS) return
    let cancelled = false
    void poppy
      .getContext()
      .then((ctx) => {
        if (!cancelled) setContext(ctx)
      })
      .catch(() => {
        // poppy_not_enabled or poppy_context_unavailable — leave hidden.
      })
    return () => {
      cancelled = true
    }
  }, [])

  if (!SHOW_DEBUG_WIDGETS) return null
  if (!context || context.kind !== "agent") return null

  return (
    <div className="fixed bottom-6 right-44 z-50 rounded-full border border-sky-300 bg-sky-50 px-3 py-1.5 font-mono text-xs text-sky-950 shadow-lg">
      {context.state === "guest" ? (
        "🤖 Guest agent session"
      ) : (
        <>
          🤖 Signed in via agent: <span className="break-all">{context.act.sub}</span>
        </>
      )}
    </div>
  )
}
