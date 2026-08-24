"use client"

import { useEffect, useRef, useState } from "react"
import { Bot, X } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { AgentChat } from "./AgentChat"

interface AgentDialogProps {
  isAuthenticated: boolean
}

export function AgentDialog({ isAuthenticated }: AgentDialogProps) {
  const [open, setOpen] = useState(false)
  const [showBridgeFrame, setShowBridgeFrame] = useState(false)
  const bridgeAttemptedRef = useRef(false)

  // Two distinct redirect-and-return flags land here:
  // - agent_bridge: the mcp-bridge visible sign-in fallback
  //   (initiate_agent_login → mcp-bridge/start?mode=redirect). Transcript is
  //   gone — reopening the dialog just saves the shopper re-clicking the
  //   launcher.
  // - agent_login: a guest's sign-in redirect (passkey/OTP/plain Auth0
  //   login — see GuestLoginPrompt.tsx). Unlike agent_bridge, AgentChat.tsx
  //   restores the actual transcript from sessionStorage for this one
  //   (lib/agent/chat-persistence.ts) — reopening the dialog here is what
  //   lets the shopper actually see that restore + auto-continue happen.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (!params.has("agent_bridge") && !params.has("agent_login")) return
    setOpen(true)
    params.delete("agent_bridge")
    params.delete("agent_login")
    const query = params.toString()
    window.history.replaceState(null, "", window.location.pathname + (query ? `?${query}` : ""))
  }, [])

  // Silent MCP bridge (see app/api/auth/agent/mcp-bridge/start) — rides the
  // shopper's existing Auth0 session via a hidden iframe so "Maison Agent"
  // (the agent's own client) gets its own token before the first message is
  // even sent. Fire once per mount, on first open; if it fails, the chat's
  // initiate_agent_login tool covers it with a visible fallback instead.
  useEffect(() => {
    if (!open || !isAuthenticated || bridgeAttemptedRef.current) return
    bridgeAttemptedRef.current = true
    setShowBridgeFrame(true)
  }, [open, isAuthenticated])

  useEffect(() => {
    if (!showBridgeFrame) return
    function onMessage(event: MessageEvent) {
      if (event.origin !== window.location.origin) return
      if (event.data?.type === "agent-mcp-bridge") {
        setShowBridgeFrame(false)
      }
    }
    window.addEventListener("message", onMessage)
    return () => window.removeEventListener("message", onMessage)
  }, [showBridgeFrame])

  return (
    <>
      {showBridgeFrame && (
        <iframe
          src="/api/auth/agent/mcp-bridge/start?mode=silent"
          style={{ display: "none" }}
          aria-hidden="true"
          title="Session bridge"
        />
      )}

      {/* Floating trigger */}
      <Button
        onClick={() => setOpen(true)}
        className="fixed bottom-6 right-6 z-50 h-14 gap-2 rounded-full shadow-lg px-5"
        aria-label="Open AI Shopping Assistant"
      >
        <Bot className="h-5 w-5" />
        <span className="hidden sm:inline text-sm font-medium">AI Assistant</span>
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent showCloseButton={false} className="flex flex-col p-0 gap-0 sm:max-w-xl h-[90vh] sm:h-[80vh] max-h-[800px]">
          <DialogHeader className="flex-shrink-0 px-4 py-3 border-b">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="w-7 h-7 rounded-full bg-accent/10 flex items-center justify-center">
                  <Bot className="h-4 w-4 text-accent" />
                </div>
                <DialogTitle className="text-base font-semibold">AI Shopping Assistant</DialogTitle>
              </div>
              <Button
                variant="ghost"
                size="icon"
                className="h-7 w-7 rounded-full"
                onClick={() => setOpen(false)}
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
          </DialogHeader>

          {/* Chat fills remaining height */}
          <div className="flex-1 min-h-0">
            <AgentChat />
          </div>
        </DialogContent>
      </Dialog>
    </>
  )
}
