import "server-only"
import { tool } from "ai"
import { z } from "zod"
import { google } from "googleapis"
import { GaxiosError } from "gaxios"
import { TokenVaultError } from "@auth0/ai/interrupts"

import { getGoogleAccessToken, withCalendar } from "@/lib/auth0-ai"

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
      const accessToken = await getGoogleAccessToken()
      try {
        const calendar = google.calendar("v3")
        const auth = new google.auth.OAuth2()
        auth.setCredentials({ access_token: accessToken })

        const eventSummary = summary || `Order ${order_number} delivery`
        const response = await calendar.events.insert({
          auth,
          calendarId: "primary",
          requestBody: {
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
          },
        })

        return {
          success: true,
          event_id: response.data.id,
          html_link: response.data.htmlLink,
          summary: eventSummary,
          delivery_date,
        }
      } catch (err: unknown) {
        if (err instanceof GaxiosError && (err as GaxiosError).status === 401) {
          throw new TokenVaultError(
            "Authorization required to access the Token Vault connection.",
          )
        }
        throw err
      }
    },
  }),
)
