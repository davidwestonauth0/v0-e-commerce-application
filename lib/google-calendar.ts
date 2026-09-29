import "server-only"

const CALENDAR_EVENTS_URL = "https://www.googleapis.com/calendar/v3/calendars/primary/events"

export class GoogleCalendarUnauthorizedError extends Error {
  constructor() {
    super("Google Calendar token was rejected — the Token Vault connection may need to be re-authorized.")
  }
}

export interface CreateCalendarEventInput {
  summary: string
  description: string
  /** ISO-8601 date (YYYY-MM-DD) — created as an all-day event on this date. */
  date: string
}

export interface CreateCalendarEventResult {
  event_id?: string
  html_link?: string
}

// Shared by lib/agent/calendar-tool.ts (the AI agent's tool) and
// app/(store)/order-confirmation/actions.ts (the plain web checkout
// journey's own "add to my calendar" button) — same Calendar API request,
// two different callers/access-token sources.
export async function createCalendarEvent(
  accessToken: string,
  input: CreateCalendarEventInput,
): Promise<CreateCalendarEventResult> {
  const body = {
    summary: input.summary,
    description: input.description,
    start: { date: input.date },
    end: { date: input.date },
    reminders: {
      useDefault: false,
      overrides: [{ method: "popup", minutes: 60 * 9 }],
    },
  }

  const response = await fetch(CALENDAR_EVENTS_URL, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
  })

  if (response.status === 401) {
    throw new GoogleCalendarUnauthorizedError()
  }

  if (!response.ok) {
    const errText = await response.text().catch(() => "")
    throw new Error(`Google Calendar API error ${response.status}: ${errText || response.statusText}`)
  }

  const data = (await response.json()) as { id?: string; htmlLink?: string }
  return { event_id: data.id, html_link: data.htmlLink }
}
