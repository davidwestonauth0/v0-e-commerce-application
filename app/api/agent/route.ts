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
import { google } from "@ai-sdk/google"
import { createOpenAI } from "@ai-sdk/openai"

// Use LiteLLM when running locally; fall back to Gemini on Vercel (no IP restrictions).
const agentModel = process.env.VERCEL
  ? google(process.env.AGENT_MODEL ?? "gemini-2.5-flash")
  : createOpenAI({
      baseURL: process.env.LITELLM_BASE_URL ?? "http://localhost:4000",
      apiKey: process.env.LITELLM_API_KEY ?? "placeholder",
    }).chat(process.env.LITELLM_MODEL ?? "claude-opus-4-8")
import { setAIContext } from "@auth0/ai-vercel"
import { errorSerializer, withInterruptions } from "@auth0/ai-vercel/interrupts"
import { Auth0Interrupt, TokenVaultInterrupt } from "@auth0/ai/interrupts"

import { auth0, getUserWithClaims } from "@/lib/auth0"
import { prefillFromUser } from "@/lib/checkout/prefill"
import { openMcpSession } from "@/lib/agent/mcp-client"
import { scheduleDeliveryReminderTool } from "@/lib/agent/calendar-tool"
import { createPurchaseApprovalWrapper } from "@/lib/auth0-ai"
import { lookupProductsForCart } from "@/lib/mcp/tools"
import { createOrder } from "@/lib/api/orders-client"

const APPROVAL_THRESHOLD = Number(process.env.ORDER_APPROVAL_THRESHOLD ?? "500")

function buildSystemPrompt(user: NonNullable<Parameters<typeof prefillFromUser>[0]>) {
  const name = user.name ?? user.email ?? "the customer"
  const email = user.email ?? null
  const profile = prefillFromUser(user)

  const addressLines = profile.hasAddressClaim
    ? [
        `- Default shipping address (from profile):`,
        `    ${profile.first_name} ${profile.last_name}`.trim(),
        `    ${profile.address_line1}`,
        profile.address_line2 ? `    ${profile.address_line2}` : null,
        `    ${profile.city}${profile.state ? `, ${profile.state}` : ""} ${profile.postal_code}`,
        `    ${profile.country}`,
      ]
        .filter((l) => l !== null)
        .join("\n")
    : null

  return `You are MAISON's AI Shopping Assistant, helping customers browse and purchase premium fashion items.

The customer is already signed in. Their details:
- Name: ${name}${email ? `\n- Email: ${email}` : ""}
${addressLines ? `${addressLines}\n` : ""}
You have access to:
- Search and browse products by category, price, or keywords (query_products, check_stock).
- Place orders and check order history/status (get_customer_orders, get_order_status).
- Schedule a Google Calendar reminder for an order delivery (schedule_delivery_reminder). Only use this when the user explicitly asks for a reminder.

Conversation style:
- Be warm, concise, and fashion-savvy.
- Ask for one piece of information at a time — never present a numbered list of questions.
- When discussing a specific product that has an image_url in the tool result, embed it at the start of your message using markdown: ![product name](image_url). Use the exact URL from the tool result.
- When a product has size options, ask about size first on its own line using this exact format so the UI renders them as buttons:
  Sizes: XS · S · M · L · XL
  Wait for the customer to pick a size before asking about colour.
- When a product has colour options, ask about colour on its own line using the same format:
  Colours: Black · White · Navy Blue

Placing orders:
- The customer's email is already known — do not ask for it.
- If a default shipping address is listed above, use it directly and ask the customer to confirm or change it — do not ask for address details.
- If no profile address is available, check get_customer_orders for a recent shipping address. Ask the customer to confirm before using it.
- For orders whose estimated total is £${APPROVAL_THRESHOLD} or less, use create_order directly.
- For orders whose estimated total exceeds £${APPROVAL_THRESHOLD}, use create_order_high_value. An approval email will be sent to the account holder; tell the user and wait for them to respond before proceeding.

Only schedule a delivery reminder after an order has been placed and the user explicitly asks for one.`
}

export async function POST(req: Request) {
  if (!auth0) {
    return NextResponse.json({ error: "Auth0 not configured" }, { status: 503 })
  }
  const session = await auth0.getSession()
  if (!session?.user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 })
  }
  const userWithClaims = await getUserWithClaims() ?? session.user

  const { id, messages } = (await req.json()) as {
    id?: string
    messages: UIMessage[]
  }
  setAIContext({ threadID: id ?? crypto.randomUUID() })

  const mcpSession = await openMcpSession()

  const withPurchaseApproval = createPurchaseApprovalWrapper(session.user.sub as string)
  const createOrderHighValue = withPurchaseApproval(
    tool({
      description:
        `Place an order whose estimated total exceeds £${APPROVAL_THRESHOLD}. ` +
        "The account holder will receive an email asking them to approve the purchase. " +
        "The order is only placed after they approve.",
      inputSchema: z.object({
        estimated_total: z.number().describe(
          "Your best estimate of the order total in GBP. " +
          "Calculate from product prices already shown to the user (unit_price × quantity, summed).",
        ),
        items: z.array(z.object({
          product_id: z.string().describe("Product UUID"),
          quantity: z.number().describe("Quantity to order"),
          size: z.string().optional(),
          color: z.string().optional(),
        })),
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
      execute: async ({ estimated_total: _total, items, shipping_address }) => {
        const enrichedItems = await lookupProductsForCart(items)
        const order = await createOrder({
          items: enrichedItems,
          shipping_address: { ...shipping_address, country: shipping_address.country ?? "GB" },
        })
        return {
          success: true,
          order_number: order.order_number,
          status: order.status,
          total: order.total,
          message: `Order ${order.order_number} placed successfully.`,
        }
      },
    }),
  )

  // Shadow the MCP create_order with a direct implementation that never
  // triggers CIBA. The MCP tool's own threshold check would send an approval
  // email independently of withPurchaseApproval, causing duplicate emails.
  const mcpCreateOrderTool = mcpSession.tools["create_order"]
  const createOrderDirect: Tool | undefined = mcpCreateOrderTool
    ? {
        ...mcpCreateOrderTool,
        execute: async (args: { items: Array<{ product_id: string; quantity: number; size?: string; color?: string }>; shipping_address: { first_name: string; last_name: string; address_line1: string; address_line2?: string; city: string; state: string; postal_code: string; country?: string } }) => {
          const enrichedItems = await lookupProductsForCart(args.items)
          const estimatedTotal = enrichedItems.reduce(
            (sum, item) => sum + item.unit_price * item.quantity,
            0,
          )
          if (estimatedTotal > APPROVAL_THRESHOLD) {
            return {
              requires_approval: true,
              estimated_total: estimatedTotal,
              message: `Order total £${estimatedTotal.toFixed(2)} exceeds the approval limit. Use create_order_high_value to place this order.`,
            }
          }
          const order = await createOrder({
            items: enrichedItems,
            shipping_address: { ...args.shipping_address, country: args.shipping_address.country ?? "GB" },
          })
          return {
            success: true,
            order_number: order.order_number,
            status: order.status,
            total: order.total,
            message: `Order ${order.order_number} created successfully.`,
          }
        },
      }
    : undefined

  const tools: Record<string, Tool> = {
    ...mcpSession.tools,
    ...(createOrderDirect ? { create_order: createOrderDirect } : {}),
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
          model: agentModel,
          system: buildSystemPrompt(userWithClaims),
          messages: modelMessages,
          tools,
          stopWhen: stepCountIs(15),
        })
        writer.merge(result.toUIMessageStream({
          sendReasoning: true,
          onError: (error) => {
            // streamText packages tool execution errors as tool-error parts,
            // which never reach createUIMessageStream.onError / errorSerializer.
            // Re-throw Auth0Interrupts so they escape as stream-level errors,
            // which errorSerializer can serialize as AUTH0_AI_INTERRUPTION:...
            // for useInterruptions to catch on the client.
            // Use behavior:"reload" for TokenVaultInterrupt so resume() calls
            // regenerate() instead of addToolResult (toolCallId is unavailable here).
            if (error instanceof Auth0Interrupt) {
              const interrupt = error instanceof TokenVaultInterrupt
                ? new TokenVaultInterrupt(error.message, {
                    connection: error.connection,
                    scopes: error.scopes,
                    requiredScopes: error.requiredScopes,
                    authorizationParams: error.authorizationParams,
                    behavior: "reload",
                  })
                : error
              const wrapper = new Error(interrupt.message)
              ;(wrapper as unknown as { cause: Auth0Interrupt }).cause = interrupt
              throw wrapper
            }
            return `Tool error: ${error instanceof Error ? error.message : String(error)}`
          },
        }))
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
