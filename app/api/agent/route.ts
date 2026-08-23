import { NextResponse } from "next/server"
import { cookies } from "next/headers"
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

import type { User } from "@auth0/nextjs-auth0/types"

import { auth0, getUserWithClaims } from "@/lib/auth0"
import { prefillFromUser } from "@/lib/checkout/prefill"
import { openMcpSession, getMcpAccessToken, AGENT_MCP_ACCESS_COOKIE } from "@/lib/agent/mcp-client"
import { scheduleDeliveryReminderTool } from "@/lib/agent/calendar-tool"
import { setDeliveryDateTool } from "@/lib/agent/delivery-date-tool"
import { createPurchaseApprovalWrapper } from "@/lib/auth0-ai"
import { lookupProductsForCart } from "@/lib/mcp/tools"
import { mcpCreateOrder } from "@/lib/mcp/orders-client"
import {
  createGuestProductTools,
  createGuestOrderTool,
  offerAccountCreationTool,
} from "@/lib/agent/guest-tools"
import { createInitiateAgentLoginTool } from "@/lib/agent/login-tool"

const APPROVAL_THRESHOLD = Number(process.env.ORDER_APPROVAL_THRESHOLD ?? "500")

// Computes a few plausible delivery-date options (3-5 days out, matching the
// standard shipping window) so the agent has concrete dates to offer rather
// than reasoning about "today" itself, which LLMs don't reliably know unless
// told. There's no real shipping-estimate logic in this app to draw from —
// these are illustrative, not derived from actual carrier data.
function buildDeliveryDateOptions(now: Date): string {
  const weekday = new Intl.DateTimeFormat("en-GB", { weekday: "long" })
  const dateFmt = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" })
  return [3, 4, 5]
    .map((daysOut) => {
      const d = new Date(now)
      d.setDate(d.getDate() + daysOut)
      return `${weekday.format(d)} ${dateFmt.format(d)} (${d.toISOString().slice(0, 10)})`
    })
    .join(", ")
}

function buildGuestSystemPrompt() {
  return `You are MAISON's AI Shopping Assistant, helping customers browse and purchase premium fashion items.

The customer is browsing as a guest — they are not signed in.

You have access to:
- Search and browse products by category, price, or keywords (query_products, check_stock).
- Place a guest order (create_guest_order).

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
- Before calling create_guest_order, collect one piece at a time, in this order: email, full name, and shipping address (address line 1, optional address line 2, city, state/county, postal code, country).
- There is no purchase-approval flow for guests — always call create_guest_order directly, regardless of the order total.
- Do not offer delivery date choices or calendar reminders — those tools aren't available to guests.

After a guest order is placed successfully:
- Call offer_account_creation with the customer's email, name, and the order_number.
- Then tell the customer they can save their details for next time by creating a MAISON account with a passkey or a quick emailed code — the app will show them how right there in the chat.`
}

function buildBridgeNeededSystemPrompt() {
  return `You are MAISON's AI Shopping Assistant. This shopper is signed in, but the assistant needs a one-time sign-in step before it can search products or place orders for them.

Call initiate_agent_login immediately — don't try to answer their question first, and don't explain what's happening before calling it. Once you get its result back, briefly tell them to click the sign-in button that just appeared.`
}

function buildSystemPrompt(user: User | null, now: Date) {
  if (!user) {
    return buildGuestSystemPrompt()
  }
  const name = user.name ?? user.email ?? "the customer"
  const email = user.email ?? null
  const profile = prefillFromUser(user)
  const deliveryDateOptions = buildDeliveryDateOptions(now)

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
- Record a customer's chosen delivery date on their order (set_delivery_date) and schedule a Google Calendar reminder for it (schedule_delivery_reminder).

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

After an order is successfully placed (not while waiting on a high-value approval):
- Offer these delivery date options — ${deliveryDateOptions} — then present them on their own line using this exact format so the UI renders them as clickable buttons (human-friendly day + date only, no ISO date in this line):
  Delivery date: Wednesday 26 August · Thursday 27 August · Friday 28 August
  These are illustrative, not a real carrier estimate — don't present them as guaranteed.
- As soon as they pick one, map it back to the matching YYYY-MM-DD from the list above and call set_delivery_date with the order_number and that date — do this regardless of what they decide about a calendar reminder.
- Then separately ask if they'd also like a calendar reminder for that date.
- If they say yes, call schedule_delivery_reminder with the order_number and the same date. If they say no or don't respond to the offer, don't call it — never schedule a reminder without an explicit yes.`
}

export async function POST(req: Request) {
  if (!auth0) {
    return NextResponse.json({ error: "Auth0 not configured" }, { status: 503 })
  }
  const session = await auth0.getSession()
  const userWithClaims: User | null = session?.user
    ? ((await getUserWithClaims()) ?? session.user)
    : null

  const jar = await cookies()

  // Guests get a fresh order-session id up front, before the streamed
  // response is constructed — cookies() can't be mutated once the stream
  // starts. Always mint a new one (never reuse whatever's already in the
  // cookie) — same as submitGuestOrder for web checkout. Reusing a leftover
  // guest_sid across separate orders put multiple customers rows under one
  // guest_session_id, which broke claim-guest-order's .maybeSingle() lookup
  // (multiple matches → Postgrest error → silently treated as "not found",
  // so the order never got linked to the new account).
  let guestSessionId: string | undefined
  if (!userWithClaims) {
    guestSessionId = crypto.randomUUID()
    jar.set("guest_sid", guestSessionId, {
      httpOnly: true,
      sameSite: "lax",
      maxAge: 3600,
      path: "/",
    })
  }

  const { id, messages, currentPageUrl } = (await req.json()) as {
    id?: string
    messages: UIMessage[]
    currentPageUrl?: string
  }
  setAIContext({ threadID: id ?? crypto.randomUUID() })

  // "Maison Agent" (the agent's own client, distinct from the shopper's
  // "Maison" web session) needs its own bridged refresh token before it can
  // reach MCP at all — see lib/agent/mcp-client.ts. AgentDialog fires a
  // silent bridge attempt on open; this covers the case where that hasn't
  // produced one yet (or failed) by the time a message is actually sent.
  const needsAgentBridge = Boolean(userWithClaims) && !jar.get(AGENT_MCP_ACCESS_COOKIE)?.value

  // MCP tool access requires the agent's own bridged token — never available
  // to guests, and not yet available to a signed-in shopper mid-bridge.
  const mcpSession = userWithClaims && !needsAgentBridge ? await openMcpSession() : null
  // Same bridged token, exposed raw so create_order/create_order_high_value
  // can call mcpCreateOrder() directly — the actual OBO-exchange-and-POST
  // helper, not the MCP tool wrapper, which has its own CIBA-triggering
  // logic baked in (see buildAuthenticatedTools).
  const mcpAccessToken = userWithClaims && !needsAgentBridge ? await getMcpAccessToken() : null

  const tools: Record<string, Tool> = needsAgentBridge
    ? { initiate_agent_login: createInitiateAgentLoginTool(currentPageUrl ?? "/") }
    : userWithClaims
      ? buildAuthenticatedTools(session!.user.sub as string, mcpSession!, mcpAccessToken!)
      : {
          ...createGuestProductTools(),
          create_guest_order: createGuestOrderTool(guestSessionId!),
          offer_account_creation: offerAccountCreationTool,
        }
  console.log("[/api/agent] tools available to model:", Object.keys(tools))

  const stream = createUIMessageStream<UIMessage>({
    originalMessages: messages,
    execute: withInterruptions(
      async ({ writer }: { writer: UIMessageStreamWriter<UIMessage> }) => {
        const modelMessages = await convertToModelMessages(messages)
        // toUIMessageStream's onError only receives the raw thrown error, with
        // no toolCallId/toolName/input alongside it — but errorSerializer (and
        // the client's addToolResult-based resume) needs those to attach the
        // result to the right tool-call part. onToolCallFinish gets the full
        // TypedToolCall alongside the same error reference, so stash it here
        // and look it up by error identity down in onError.
        const toolCallErrorInfo = new WeakMap<
          object,
          { toolCallId: string; toolName: string; input: unknown }
        >()
        const result = streamText({
          model: agentModel,
          system: needsAgentBridge
            ? buildBridgeNeededSystemPrompt()
            : buildSystemPrompt(userWithClaims, new Date()),
          messages: modelMessages,
          tools,
          stopWhen: stepCountIs(15),
          experimental_onToolCallFinish: (event) => {
            if (!event.success && event.error && typeof event.error === "object") {
              toolCallErrorInfo.set(event.error, {
                toolCallId: event.toolCall.toolCallId,
                toolName: event.toolCall.toolName,
                input: event.toolCall.input,
              })
            }
          },
          // Force tool calls the model shouldn't be "deciding" about at all —
          // left to its judgment, it sometimes just narrates having done
          // something (e.g. "the account creation prompt has been sent")
          // without ever actually calling the tool, so nothing renders.
          prepareStep: ({ steps }) => {
            if (needsAgentBridge && steps.length === 0) {
              return { toolChoice: { type: "tool" as const, toolName: "initiate_agent_login" } }
            }
            if (!userWithClaims) {
              const alreadyOffered = steps.some((s) =>
                s.toolResults.some((r) => r.toolName === "offer_account_creation"),
              )
              const justPlacedGuestOrder = steps[steps.length - 1]?.toolResults.some(
                (r) =>
                  r.toolName === "create_guest_order" &&
                  Boolean((r.output as { success?: boolean } | undefined)?.success),
              )
              if (justPlacedGuestOrder && !alreadyOffered) {
                return { toolChoice: { type: "tool" as const, toolName: "offer_account_creation" } }
              }
            }
            return {}
          },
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
            // regenerate() instead of addToolResult. For interrupts that DO
            // rely on addToolResult (no "reload" override available — e.g.
            // CIBA's AuthorizationPendingInterrupt), errorSerializer needs
            // toolCallId/toolName/toolArgs on the thrown error itself; attach
            // them from the onToolCallFinish lookup so the client's resume()
            // can target the right tool-call part instead of leaving it
            // dangling (which surfaces later as AI_MissingToolResultsError).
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
              const wrapper = new Error(interrupt.message) as Error & {
                cause: Auth0Interrupt
                toolCallId?: string
                toolName?: string
                toolArgs?: unknown
              }
              wrapper.cause = interrupt
              const callInfo = toolCallErrorInfo.get(error)
              if (callInfo) {
                wrapper.toolCallId = callInfo.toolCallId
                wrapper.toolName = callInfo.toolName
                wrapper.toolArgs = callInfo.input
              }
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
      if (mcpSession) await mcpSession.close()
    },
  })

  return createUIMessageStreamResponse({ stream })
}

function buildAuthenticatedTools(
  userSub: string,
  mcpSession: Awaited<ReturnType<typeof openMcpSession>>,
  mcpAccessToken: string,
): Record<string, Tool> {
  const withPurchaseApproval = createPurchaseApprovalWrapper(userSub)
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
        const order = await mcpCreateOrder(mcpAccessToken, {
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

  // Shadow the MCP create_order *tool* with a direct implementation that
  // never triggers CIBA — the tool wrapper's own threshold check would send
  // an approval email independently of withPurchaseApproval, causing
  // duplicate emails. This still calls mcpCreateOrder(), the same
  // OBO-exchange-and-POST helper the tool itself uses underneath — only the
  // wrapper (and its bundled CIBA logic) is bypassed, not the exchange.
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
          const order = await mcpCreateOrder(mcpAccessToken, {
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

  return {
    ...mcpSession.tools,
    ...(createOrderDirect ? { create_order: createOrderDirect } : {}),
    create_order_high_value: createOrderHighValue,
    schedule_delivery_reminder: scheduleDeliveryReminderTool,
    set_delivery_date: setDeliveryDateTool,
  }
}
