import { NextResponse } from "next/server"
import {
  streamText,
  tool,
  convertToModelMessages,
  stepCountIs,
  createUIMessageStream,
  createUIMessageStreamResponse,
  type Tool,
  type UIMessage,
  type UIMessageStreamWriter,
} from "ai"
import { z } from "zod"
import { createOpenAI } from "@ai-sdk/openai"

const litellm = createOpenAI({
  baseURL: process.env.LITELLM_BASE_URL ?? "http://localhost:4000",
  apiKey: process.env.LITELLM_API_KEY ?? "placeholder",
  // "compatible" forces /v1/chat/completions — LiteLLM does not implement
  // OpenAI's newer Responses API (/v1/responses) which is the default in v3+.
  compatibility: "compatible",
})
import { setAIContext } from "@auth0/ai-vercel"
import { errorSerializer, withInterruptions } from "@auth0/ai-vercel/interrupts"

import { auth0 } from "@/lib/auth0"
import { openMcpSession } from "@/lib/agent/mcp-client"
import { scheduleDeliveryReminderTool } from "@/lib/agent/calendar-tool"
import { createPurchaseApprovalWrapper } from "@/lib/auth0-ai"

const APPROVAL_THRESHOLD = Number(process.env.ORDER_APPROVAL_THRESHOLD ?? "500")

const SYSTEM_PROMPT = `You are MAISON's AI Shopping Assistant, helping customers browse and purchase premium fashion items.

You have access to:
- Search and browse products by category, price, or keywords (query_products, check_stock).
- Place orders and check order history/status (get_customer_orders, get_order_status).
- Schedule a Google Calendar reminder for an order delivery (schedule_delivery_reminder). Only use this when the user explicitly asks for a reminder.

Placing orders:
- Always confirm important details with the user before placing any order.
- The shipping address must be supplied by the user before placing an order. Country defaults to GB if not stated.
- For orders whose estimated total is £${APPROVAL_THRESHOLD} or less, use create_order directly.
- For orders whose estimated total exceeds £${APPROVAL_THRESHOLD}, use create_order_high_value instead. This requires the account holder to approve the purchase by email before the order is placed. Include your best estimate of the total in GBP as estimated_total — you can calculate this from the product prices you've already shown the user (unit_price × quantity for each item, summed). Tell the user that an approval email has been sent and that the order will be placed once they approve it.

Be helpful, friendly, and fashion-savvy. Present products clearly with pricing and availability.

Only schedule a delivery reminder after an order has been placed and the user explicitly asks for a calendar reminder.`

export async function POST(req: Request) {
  if (!auth0) {
    return NextResponse.json({ error: "Auth0 not configured" }, { status: 503 })
  }
  const session = await auth0.getSession()
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }

  const { id, messages } = (await req.json()) as {
    id?: string
    messages: UIMessage[]
  }
  setAIContext({ threadID: id ?? crypto.randomUUID() })

  const mcpSession = await openMcpSession()

  // Wrap create_order_high_value with CIBA async authorization.
  // Auth0 emails the user an approve/deny link; withInterruptions (below)
  // suspends the agent until they respond.
  const withPurchaseApproval = createPurchaseApprovalWrapper(session.user.sub as string)
  const createOrderHighValue = withPurchaseApproval(
    tool({
      description:
        `Place an order whose estimated total exceeds £${APPROVAL_THRESHOLD}. ` +
        "The account holder will receive an email asking them to approve the purchase. " +
        "The order is only placed after they approve.",
      inputSchema: z.object({
        estimated_total: z
          .number()
          .describe(
            "Your best estimate of the order total in GBP. " +
              "Calculate from product prices already shown to the user (unit_price × quantity, summed).",
          ),
        customer_email: z
          .string()
          .optional()
          .describe(
            "Customer email. If omitted, the authenticated user's email is used.",
          ),
        items: z.array(
          z.object({
            product_id: z.string().describe("Product UUID"),
            quantity: z.number().describe("Quantity to order"),
            size: z.string().optional(),
            color: z.string().optional(),
          }),
        ),
        shipping_address: z.object({
          first_name: z.string(),
          last_name: z.string(),
          address_line1: z.string(),
          address_line2: z.string().optional(),
          city: z.string(),
          state: z.string(),
          postal_code: z.string(),
          country: z.string().optional(),
        }),
      }),
      execute: async ({ estimated_total: _total, ...orderArgs }, options) => {
        const mcpCreateOrder = mcpSession.tools["create_order"]
        if (!mcpCreateOrder?.execute) {
          throw new Error("create_order MCP tool is not available")
        }
        return mcpCreateOrder.execute(orderArgs as Parameters<typeof mcpCreateOrder.execute>[0], options)
      },
    }),
  )

  const tools: Record<string, Tool> = {
    ...mcpSession.tools,
    create_order_high_value: createOrderHighValue,
    schedule_delivery_reminder: scheduleDeliveryReminderTool,
  }
  console.log("[/api/agent] tools available to model:", Object.keys(tools))

  const stream = createUIMessageStream<UIMessage>({
    originalMessages: messages,
    execute: withInterruptions(
      async ({ writer }: { writer: UIMessageStreamWriter<UIMessage> }) => {
        const modelMessages = await convertToModelMessages(messages)
        const result = streamText({
          model: litellm(process.env.LITELLM_MODEL ?? "gemini-2.5-flash"),
          system: SYSTEM_PROMPT,
          messages: modelMessages,
          tools,
          stopWhen: stepCountIs(15),
        })
        writer.merge(result.toUIMessageStream({ sendReasoning: true }))
      },
      { messages, tools: tools as unknown as Record<string, unknown> },
    ),
    onError: errorSerializer((err: unknown) => {
      console.error("[/api/agent] error:", err)
      return `Agent error: ${(err as Error).message}`
    }),
    onFinish: async () => {
      await mcpSession.close()
    },
  })

  return createUIMessageStreamResponse({ stream })
}
