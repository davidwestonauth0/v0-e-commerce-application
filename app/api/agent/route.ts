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
import { setAIContext, getAsyncAuthorizationCredentials } from "@auth0/ai-vercel"
import { errorSerializer, invokeTools } from "@auth0/ai-vercel/interrupts"
import { Auth0Interrupt, TokenVaultInterrupt } from "@auth0/ai/interrupts"

import type { User } from "@auth0/nextjs-auth0/types"

import { auth0, getUserWithClaims } from "@/lib/auth0"
import { prefillFromUser } from "@/lib/checkout/prefill"
import {
  openMcpSession,
  getMcpAccessToken,
  isAgentBridgeStale,
  AGENT_MCP_ACCESS_COOKIE,
} from "@/lib/agent/mcp-client"
import { scheduleDeliveryReminderTool } from "@/lib/agent/calendar-tool"
import { setDeliveryDateTool } from "@/lib/agent/delivery-date-tool"
import { createOrderHighValueAuthorizer } from "@/lib/auth0-ai"
import { runWithAgentRequestContext } from "@/lib/agent/request-context"
import { lookupProductsForCart } from "@/lib/mcp/tools"
import { mcpCreateOrder, createOrderWithBearerToken } from "@/lib/mcp/orders-client"
import { createGuestProductTools, startGuestLoginTool } from "@/lib/agent/guest-tools"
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
- Start the sign-in flow for a guest who's ready to check out (start_guest_login).

Conversation style:
- Be warm, concise, and fashion-savvy.
- Ask for one piece of information at a time — never present a numbered list of questions.
- When discussing a specific product that has an image_url in the tool result, embed it at the start of your message using markdown: ![product name](image_url). Use the exact URL from the tool result.
- When a product has size options, ask about size first on its own line using this exact format so the UI renders them as buttons:
  Sizes: XS · S · M · L · XL
  Wait for the customer to pick a size before asking about colour.
- When a product has colour options, ask about colour on its own line using the same format:
  Colours: Black · White · Navy Blue

Checking out:
- There is no guest ordering — every order requires sign-in first, same as the rest of the app.
- Once the customer has picked what they want and you know what they're buying, call start_guest_login. Pass along their email/name if they've already mentioned it, so they don't have to repeat themselves. Don't collect a full shipping address before this — that happens once they're signed in.
- After calling start_guest_login, briefly tell them to use one of the sign-in options that just appeared, then wait — don't ask them anything else until they're signed in.
- Do not offer delivery date choices or calendar reminders — those tools aren't available to guests.`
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
- For orders whose estimated total exceeds £${APPROVAL_THRESHOLD}, use create_order_high_value. Before calling it, tell the user an approval request will be sent to the account holder and that you'll wait for a response. Once the call actually returns a result (this may take a little while — the tool itself handles waiting for the response, so just call it once and use whatever it comes back with), that result is the final outcome: if success is true, the approval already happened and the order is placed — confirm it plainly (order number, items) and do not say anything about still waiting on approval or an email, since by this point there's nothing left to wait for. If success is false, tell the user it wasn't approved or failed, using the returned message.

After an order is successfully placed (including a high-value order once create_order_high_value returns success — not while it's still awaiting approval):
- Offer these delivery date options — ${deliveryDateOptions} — then present them on their own line using this exact format so the UI renders them as clickable buttons (human-friendly day + date only, no ISO date in this line):
  Delivery date: Wednesday 26 August · Thursday 27 August · Friday 28 August
  These are illustrative, not a real carrier estimate — don't present them as guaranteed.
- As soon as they pick one, map it back to the matching YYYY-MM-DD from the list above and call set_delivery_date with the order_number and that date — do this regardless of what they decide about a calendar reminder.
- Then separately ask if they'd also like a calendar reminder for that date.
- If they say yes, call schedule_delivery_reminder with the order_number and the same date. If they say no or don't respond to the offer, don't call it — never schedule a reminder without an explicit yes.`
}

// Resumes a tool call the client left in continueInterruption state via
// addToolResult() — e.g. the next CIBA poll. invokeTools() (from
// @auth0/ai-vercel/interrupts) does the actual re-execution, but on a repeat
// interrupt (2nd+ poll) it wraps the real error in a bare AISDKError and
// drops toolCallId/toolName/input off it entirely — the same fields
// errorSerializer needs to let the client's addToolResult() match the
// interrupt back to the right tool-call part. So we read those fields off
// the pending tool-call part ourselves, before invokeTools can lose them,
// and reattach them to whatever it throws.
async function resumeInterruptedTool(
  messages: UIMessage[],
  tools: Record<string, Tool>,
): Promise<void> {
  const lastMessage = messages[messages.length - 1]
  const lastPart = lastMessage?.parts?.[lastMessage.parts.length - 1] as
    | {
        type: string
        toolCallId?: string
        input?: unknown
        state?: string
        output?: { continueInterruption?: boolean; toolName?: string }
      }
    | undefined
  const pendingCallInfo =
    lastPart?.type?.startsWith("tool-") &&
    lastPart.state === "output-available" &&
    lastPart.output?.continueInterruption &&
    lastPart.toolCallId &&
    lastPart.output.toolName
      ? {
          toolCallId: lastPart.toolCallId,
          toolName: lastPart.output.toolName,
          input: lastPart.input,
        }
      : undefined

  console.log("[resumeInterruptedTool] last part:", {
    type: lastPart?.type,
    state: lastPart?.state,
    output: lastPart?.output,
    pendingCallInfoDetected: Boolean(pendingCallInfo),
  })

  try {
    await invokeTools({ messages, tools })
    console.log("[resumeInterruptedTool] invokeTools resolved without throwing")
  } catch (err) {
    console.log("[resumeInterruptedTool] invokeTools threw:", {
      name: err instanceof Error ? err.name : typeof err,
      message: err instanceof Error ? err.message : String(err),
      cause: err instanceof Error ? err.cause : undefined,
    })
    const cause = err instanceof Error && err.cause ? err.cause : err
    const wrapper = new Error(cause instanceof Error ? cause.message : String(cause)) as Error & {
      cause: unknown
      toolCallId?: string
      toolName?: string
      toolArgs?: unknown
    }
    wrapper.cause = cause
    if (pendingCallInfo) {
      wrapper.toolCallId = pendingCallInfo.toolCallId
      wrapper.toolName = pendingCallInfo.toolName
      wrapper.toolArgs = pendingCallInfo.input
    }
    throw wrapper
  }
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

  const { id, messages, currentPageUrl } = (await req.json()) as {
    id?: string
    messages: UIMessage[]
    currentPageUrl?: string
  }
  // userSub tags along so createPurchaseApprovalWrapper's userID resolver
  // (lib/auth0-ai.ts) can read it via getAIContext() — that wrapper has to be
  // a stable, module-level singleton (see the comment there for why), so it
  // can no longer take userSub as a per-call construction argument. Not part
  // of VercelAIContext's declared type, but setAIContext just stores
  // whatever object it's given (AsyncLocalStorage), so this rides along fine.
  const aiContextParams = { threadID: id ?? crypto.randomUUID(), userSub: session?.user?.sub }
  setAIContext(aiContextParams)

  // "Maison Agent" (the agent's own client, distinct from the shopper's
  // "Maison" web session) needs its own bridged refresh token before it can
  // reach MCP at all — see lib/agent/mcp-client.ts. AgentDialog fires a
  // silent bridge attempt on open; this covers the case where that hasn't
  // produced one yet (or failed) by the time a message is actually sent.
  // Also re-bridges when the cookie is stale — minted for a different (or
  // since-deleted) user than the one currently signed in — rather than
  // trusting it just because it's present and unexpired.
  const bridgeCookieValue = jar.get(AGENT_MCP_ACCESS_COOKIE)?.value
  const needsAgentBridge =
    Boolean(userWithClaims) && isAgentBridgeStale(bridgeCookieValue, session!.user.sub)
  if (needsAgentBridge && bridgeCookieValue) {
    jar.delete(AGENT_MCP_ACCESS_COOKIE)
  }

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
      ? buildAuthenticatedTools(mcpSession!, mcpAccessToken!)
      : {
          ...createGuestProductTools(),
          start_guest_login: startGuestLoginTool,
        }
  console.log("[/api/agent] tools available to model:", Object.keys(tools))

  // Wrapping in runWithAgentRequestContext (rather than passing userSub
  // through the call chain) is what lets createOrderHighValueAuthorizer
  // (lib/auth0-ai.ts) be a stable, module-level singleton instead of
  // recreated per request — see the comment there for why that matters.
  // createUIMessageStream's execute callback is invoked synchronously as
  // part of this call, so AsyncLocalStorage's context propagates through
  // its whole async continuation even though buildStream() itself returns
  // immediately.
  function buildStream() {
    return createUIMessageStream<UIMessage>({
    originalMessages: messages,
    execute: async ({ writer }: { writer: UIMessageStreamWriter<UIMessage> }) => {
      // Resumes a tool call left in continueInterruption state by a prior
      // addToolResult() — e.g. the next CIBA poll. Must run before streamText
      // so the model doesn't get asked to reconsider a call that's already
      // mid-flight.
      await resumeInterruptedTool(messages, tools as unknown as Record<string, Tool>)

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
      const modelMessages = await convertToModelMessages(messages)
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
          // for useInterruptions to catch on the client. Reattach
          // toolCallId/toolName/toolArgs from the WeakMap above — errorSerializer
          // reads them off the wrapper itself, and without them addToolResult()
          // can't match the interrupt back to its tool-call part on the client.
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
    onError: errorSerializer((err: unknown) => {
      console.error("[/api/agent] error:", err)
      return `Agent error: ${(err as Error).message}`
    }),
    onFinish: async () => {
      if (mcpSession) await mcpSession.close()
    },
    })
  }

  const stream = userWithClaims
    ? runWithAgentRequestContext({ userSub: session!.user.sub }, buildStream)
    : buildStream()

  return createUIMessageStreamResponse({ stream })
}

function buildAuthenticatedTools(
  mcpSession: Awaited<ReturnType<typeof openMcpSession>>,
  mcpAccessToken: string,
): Record<string, Tool> {
  const createOrderHighValue = createOrderHighValueAuthorizer(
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
        try {
          // Use the CIBA-issued token itself (scoped to ORDERS_AUDIENCE with
          // the RAR authorizationDetails from createPurchaseApprovalWrapper)
          // rather than the unrelated MCP-bridge token — this is what
          // actually gets the Orders API a token bound to exactly what the
          // account holder approved, instead of discarding that entirely.
          // Only available inside withAsyncAuthorization's execution context,
          // which this always runs in — a missing value means the SDK didn't
          // set up that context as expected, not a recoverable order failure.
          const credentials = getAsyncAuthorizationCredentials()
          if (!credentials) {
            throw new Error("No CIBA credentials available after approval")
          }
          const order = await createOrderWithBearerToken(credentials.accessToken, {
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
        } catch (err) {
          console.error("[create_order_high_value] order creation failed:", err)
          const message = err instanceof Error ? err.message : String(err)
          return {
            success: false,
            error: message,
            message: `Could not place the order: ${message}. Please try again or contact support.`,
          }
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
          try {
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
          } catch (err) {
            console.error("[create_order] mcpCreateOrder failed:", err)
            const message = err instanceof Error ? err.message : String(err)
            return {
              success: false,
              error: message,
              message: `Could not place the order: ${message}. Please try again or contact support.`,
            }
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
