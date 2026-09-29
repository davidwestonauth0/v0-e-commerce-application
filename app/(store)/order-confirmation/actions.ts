"use server"

import { auth0 } from "@/lib/auth0"
import { AccessTokenForConnectionError } from "@auth0/nextjs-auth0/errors"
import { createCalendarEvent, GoogleCalendarUnauthorizedError } from "@/lib/google-calendar"

export type AddCalendarReminderResult =
  | { ok: true; html_link?: string }
  | { ok: false; needsConnect: true }
  | { ok: false; error: string }

// The plain web checkout journey's own "add to my calendar" button — calls
// the Calendar API directly rather than through the agent-specific
// withCalendar/Token-Vault-interrupt wrapper (lib/auth0-ai.ts), since that
// wrapper's interrupt-and-resume flow is a Vercel AI SDK tool-calling
// concept this ordinary Server Action doesn't participate in.
export async function addCalendarReminder(
  orderNumber: string,
  date: string,
  kind: "delivery" | "collection",
): Promise<AddCalendarReminderResult> {
  if (!auth0) return { ok: false, error: "Auth0 is not configured" }

  let accessToken: string
  try {
    const result = await auth0.getAccessTokenForConnection({ connection: "google-oauth2" })
    accessToken = result.token
  } catch (err) {
    if (err instanceof AccessTokenForConnectionError) {
      return { ok: false, needsConnect: true }
    }
    return { ok: false, error: err instanceof Error ? err.message : "Could not get a Google access token" }
  }

  const summary =
    kind === "collection" ? `Collect order ${orderNumber} in store` : `Order ${orderNumber} delivery`
  const description =
    kind === "collection"
      ? `Reminder: MAISON order ${orderNumber} is ready to collect in store today.`
      : `Reminder: MAISON order ${orderNumber} is expected to arrive today.`

  try {
    const result = await createCalendarEvent(accessToken, { summary, description, date })
    return { ok: true, html_link: result.html_link }
  } catch (err) {
    if (err instanceof GoogleCalendarUnauthorizedError) {
      return { ok: false, needsConnect: true }
    }
    return { ok: false, error: err instanceof Error ? err.message : "Failed to create calendar event" }
  }
}
