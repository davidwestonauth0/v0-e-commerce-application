import "server-only"
import { tool } from "ai"
import { z } from "zod"
import { TokenVaultError } from "@auth0/ai/interrupts"

import { getGoogleAccessToken, withCalendar } from "@/lib/auth0-ai"

const CALENDAR_EVENTS_URL =
  "https://www.googleapis.com/calendar/v3/calendars/primary/events"

export const scheduleDeliveryReminderTool = withCalendar(
  tool({
    description:
      "Schedule a delivery reminder on the user's primary Google Calendar. Use this after the user has placed an order and asked for a reminder of when their order will be delivered.",
    inputSchema: z.object({
      order_number: z
        .string()
        .describe("The order number, e.g. ORD-ABC123-XYZ, to reference in the event."),
      delivery_date: z
        .string()
        .describe(
          "The expected delivery date as ISO-8601 (YYYY-MM-DD). The reminder will be created as an all-day event on this date.",
        ),
      summary: z
        .string()
        .optional()
        .describe(
          "Optional event summary. Defaults to 'Order <order_number> delivery'.",
        ),
      description: z
        .string()
        .optional()
        .describe("Optional event description with order details."),
    }),
    execute: async ({ order_number, delivery_date, summary, description }) => {
      console.log("[calendar-tool] execute called", { order_number, delivery_date })
      let accessToken: string
      try {
        accessToken = await getGoogleAccessToken()
        console.log("[calendar-tool] got google access token", {
          tokenLength: accessToken?.length,
        })
      } catch (err) {
        console.log("[calendar-tool] getGoogleAccessToken threw", {
          name: (err as Error)?.name,
          message: (err as Error)?.message,
          isInterrupt: typeof err === "object" && err !== null && "name" in err
            ? String((err as { name: string }).name).includes("Interrupt")
            : false,
        })
        throw err
      }
      const eventSummary = summary || `Order ${order_number} delivery`

      const body = {
        summary: eventSummary,
        description:
          description ||
          `Reminder: MAISON order ${order_number} is expected to arrive today.`,
        start: { date: delivery_date },
        end: { date: delivery_date },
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
        throw new TokenVaultError(
          "Authorization required to access the Token Vault connection.",
        )
      }

      if (!response.ok) {
        const errText = await response.text().catch(() => "")
        console.error(
          `[calendar-tool] Google Calendar API error ${response.status}:`,
          errText || response.statusText,
        )
        throw new Error(
          `Google Calendar API error ${response.status}: ${errText || response.statusText}`,
        )
      }

      const data = (await response.json()) as {
        id?: string
        htmlLink?: string
      }

      return {
        success: true,
        event_id: data.id,
        html_link: data.htmlLink,
        summary: eventSummary,
        delivery_date,
      }
    },
  }),
)
