"use client"

import { useState } from "react"
import { toast } from "sonner"
import { CalendarPlus } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Spinner } from "@/components/ui/spinner"
import { addCalendarReminder } from "@/app/(store)/order-confirmation/actions"

interface CalendarReminderButtonProps {
  orderNumber: string
  date: string
  kind: "delivery" | "collection"
  returnTo: string
}

export function CalendarReminderButton({ orderNumber, date, kind, returnTo }: CalendarReminderButtonProps) {
  const [isLoading, setIsLoading] = useState(false)
  const [eventLink, setEventLink] = useState<string | null>(null)

  async function handleConnect() {
    setIsLoading(true)
    try {
      const res = await fetch("/api/account/connected-accounts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ connection: "google-oauth2", returnTo }),
      })
      const body = (await res.json()) as { connect_uri?: string; error?: string }
      if (!res.ok || !body.connect_uri) {
        throw new Error(body.error ?? `Failed to initiate connect (${res.status})`)
      }
      window.location.href = body.connect_uri
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not connect Google Calendar")
      setIsLoading(false)
    }
  }

  async function handleAdd() {
    setIsLoading(true)
    try {
      const result = await addCalendarReminder(orderNumber, date, kind)
      if (result.ok) {
        setEventLink(result.html_link ?? null)
        toast.success("Reminder added to your Google Calendar")
        return
      }
      if ("needsConnect" in result) {
        await handleConnect()
        return
      }
      toast.error(result.error)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not add reminder")
    } finally {
      setIsLoading(false)
    }
  }

  if (eventLink) {
    return (
      <a href={eventLink} target="_blank" rel="noopener noreferrer" className="text-sm underline text-accent">
        View event in Google Calendar
      </a>
    )
  }

  return (
    <Button type="button" variant="outline" onClick={handleAdd} disabled={isLoading}>
      {isLoading ? <Spinner className="mr-2 h-4 w-4" /> : <CalendarPlus className="mr-2 h-4 w-4" />}
      Add reminder to Google Calendar
    </Button>
  )
}
