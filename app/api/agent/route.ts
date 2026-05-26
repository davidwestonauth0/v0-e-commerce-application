import { NextResponse } from "next/server"
import {
  streamText,
  convertToModelMessages,
  stepCountIs,
  createUIMessageStream,
  createUIMessageStreamResponse,
  type Tool,
  type UIMessage,
  type UIMessageStreamWriter,
} from "ai"
import { google } from "@ai-sdk/google"
import { setAIContext } from "@auth0/ai-vercel"
import { errorSerializer, withInterruptions } from "@auth0/ai-vercel/interrupts"

import { auth0 } from "@/lib/auth0"
import { openMcpSession } from "@/lib/agent/mcp-client"
import { scheduleDeliveryReminderTool } from "@/lib/agent/calendar-tool"

const SYSTEM_PROMPT = `You are MAISON's AI Shopping Assistant, helping customers browse and purchase premium fashion items.

You have access to:
- Search and browse products by category, price, or keywords (query_products, check_stock).
- Place orders (create_order) and check order history/status (get_customer_orders, get_order_status).
- Schedule a Google Calendar reminder for an order delivery (schedule_delivery_reminder). Only use this when the user explicitly asks for a reminder.

Be helpful, friendly, and fashion-savvy. Always confirm important actions like placing orders before executing them. Present products clearly with pricing and availability.

Important:
- The shipping address must be supplied by the user before placing an order. Country defaults to US if not stated.
- Only schedule a delivery reminder after an order has been placed and the user explicitly asks for a calendar reminder.`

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
  const tools: Record<string, Tool> = {
    ...mcpSession.tools,
    schedule_delivery_reminder: scheduleDeliveryReminderTool,
  }
  console.log("[/api/agent] tools available to model:", Object.keys(tools))

  const stream = createUIMessageStream<UIMessage>({
    originalMessages: messages,
    execute: withInterruptions(
      async ({ writer }: { writer: UIMessageStreamWriter<UIMessage> }) => {
        const modelMessages = await convertToModelMessages(messages)
        const result = streamText({
          model: google("gemini-2.5-flash"),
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
