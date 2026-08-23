import "server-only"
import { tool } from "ai"
import { z } from "zod"

import { updateOrderDeliveryDate } from "@/lib/api/orders-client"

export const setDeliveryDateTool = tool({
  description:
    "Record the customer's chosen estimated delivery date on an order. Call this as soon as they pick one of the offered delivery date options, regardless of whether they also want a calendar reminder.",
  inputSchema: z.object({
    order_number: z.string().describe("The order number, e.g. ORD-ABC123-XYZ."),
    delivery_date: z
      .string()
      .describe("The chosen delivery date as ISO-8601 (YYYY-MM-DD)."),
  }),
  execute: async ({ order_number, delivery_date }) => {
    const order = await updateOrderDeliveryDate(order_number, delivery_date)
    return {
      success: true,
      order_number: order.order_number,
      estimated_delivery_date: order.estimated_delivery_date,
    }
  },
})
