"use client"

import { useState } from "react"
import { Bot, X } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { AgentChat } from "./AgentChat"

export function AgentDialog() {
  const [open, setOpen] = useState(false)

  return (
    <>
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
