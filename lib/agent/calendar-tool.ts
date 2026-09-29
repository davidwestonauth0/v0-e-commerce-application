import "server-only"
import { tool } from "ai"
import { z } from "zod"
import { TokenVaultError } from "@auth0/ai/interrupts"

import { getGoogleAccessToken, withCalendar } from "@/lib/auth0-ai"
import { createCalendarEvent, GoogleCalendarUnauthorizedError } from "@/lib/google-calendar"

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

      let result
      try {
        result = await createCalendarEvent(accessToken, {
          summary: eventSummary,
          description: description || `Reminder: MAISON order ${order_number} is expected to arrive today.`,
          date: delivery_date,
        })
      } catch (err) {
        if (err instanceof GoogleCalendarUnauthorizedError) {
          throw new TokenVaultError("Authorization required to access the Token Vault connection.")
        }
        console.error("[calendar-tool] Google Calendar API error:", err)
        throw err
      }

      return {
        success: true,
        event_id: result.event_id,
        html_link: result.html_link,
        summary: eventSummary,
        delivery_date,
      }
    },
  }),
)
