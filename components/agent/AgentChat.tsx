"use client"

import React, { useEffect, useRef, useState } from "react"
import { useChat } from "@ai-sdk/react"
import {
  DefaultChatTransport,
  getToolName,
  lastAssistantMessageIsCompleteWithToolCalls,
  type UIMessage,
} from "ai"
import { useInterruptions } from "@auth0/ai-vercel/react"
import {
  TokenVaultInterrupt,
  AuthorizationPendingInterrupt,
  AuthorizationPollingInterrupt,
  AccessDeniedInterrupt,
  AuthorizationRequestExpiredInterrupt,
} from "@auth0/ai/interrupts"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Badge } from "@/components/ui/badge"
import { ScrollArea } from "@/components/ui/scroll-area"
import {
  Send,
  Bot,
  User,
  Loader2,
  Sparkles,
  Package,
  Search,
  ShoppingCart,
  Calendar as CalendarIcon,
  Mail,
  XCircle,
  LogIn,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { TokenVaultConsent } from "@/components/auth0-ai/TokenVault"
import { GuestLoginPrompt } from "./GuestLoginPrompt"
import { consumePersistedAgentChat, persistAgentChatBeforeRedirect } from "@/lib/agent/chat-persistence"

// AI SDK v5+ streams tool parts as `{ type: "tool-<name>", state, input, output }`
// (or `{ type: "dynamic-tool", toolName, ... }` for dynamicTool()) — there's no
// flat `toolName`/`args` field the way there was in v4's `tool-invocation` part,
// so toolName is derived via the SDK's own getToolName() helper below.
interface ToolInvocationPart {
  type: string
  toolCallId: string
  state: string
  input?: unknown
  output?: unknown
}

const TOOL_LABELS: Record<string, string> = {
  query_products: "Searching products",
  check_stock: "Checking stock",
  create_order: "Placing order",
  create_order_high_value: "Requesting purchase approval",
  get_order_status: "Checking order",
  get_customer_orders: "Getting order history",
  schedule_delivery_reminder: "Scheduling reminder",
  start_guest_login: "Sign-in required",
  initiate_agent_login: "Sign-in required",
  set_delivery_date: "Setting delivery date",
}

const TOOL_ICONS: Record<string, React.ReactNode> = {
  query_products: <Search className="h-3 w-3" />,
  check_stock: <Package className="h-3 w-3" />,
  create_order: <ShoppingCart className="h-3 w-3" />,
  create_order_high_value: <ShoppingCart className="h-3 w-3" />,
  get_order_status: <Package className="h-3 w-3" />,
  get_customer_orders: <Package className="h-3 w-3" />,
  schedule_delivery_reminder: <CalendarIcon className="h-3 w-3" />,
  set_delivery_date: <CalendarIcon className="h-3 w-3" />,
  start_guest_login: <LogIn className="h-3 w-3" />,
  initiate_agent_login: <LogIn className="h-3 w-3" />,
}

// Renders a one-line arg summary; nested objects/arrays (e.g. shipping_address,
// items) have no useful single-line form, so summarize rather than dumping
// "[object Object]" from a naive String() coercion.
function formatArgValue(v: unknown): string | null {
  if (v === undefined || v === null) return null
  if (Array.isArray(v)) return `${v.length} item${v.length === 1 ? "" : "s"}`
  if (typeof v === "object") return null
  return String(v).slice(0, 50)
}

function ToolCallDisplay({
  part,
  onBeforeRedirect,
}: {
  part: ToolInvocationPart
  onBeforeRedirect: () => void
}) {
  const { state, input: args, output } = part
  const toolName = getToolName(part as Parameters<typeof getToolName>[0])
  return (
    <div className="my-2 p-3 bg-muted/50 rounded-lg border border-border/50">
      <div className="flex items-center gap-2 mb-2">
        <Badge variant="secondary" className="gap-1">
          {TOOL_ICONS[toolName] ?? <Sparkles className="h-3 w-3" />}
          <span>{TOOL_LABELS[toolName] || toolName}</span>
        </Badge>
        {(state === "input-streaming" || state === "input-available") && (
          <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
        )}
      </div>
      {(args != null && typeof args === "object") ? (
        <div className="text-xs text-muted-foreground mb-2">
          {Object.entries(args as Record<string, unknown>)
            .map(([k, v]) => [k, formatArgValue(v)] as const)
            .filter((entry): entry is [string, string] => entry[1] !== null)
            .map(([k, v]) => (
              <span key={k} className="mr-3">
                <span className="font-medium">{k}:</span> {v}
              </span>
            ))}
        </div>
      ) : null}
      {state === "output-available" && output != null && (
        <div className="mt-2 text-sm">
          <ToolOutputDisplay output={output} toolName={toolName} onBeforeRedirect={onBeforeRedirect} />
        </div>
      )}
    </div>
  )
}

function ToolOutputDisplay({
  output,
  toolName,
  onBeforeRedirect,
}: {
  output: unknown
  toolName: string
  onBeforeRedirect: () => void
}) {
  if (!output || typeof output !== "object") return null
  const data = output as Record<string, unknown>

  // The assistant's own reply already confirms this ("Thursday 27 August it
  // is!") — no need to also dump the raw tool result underneath it.
  if (toolName === "set_delivery_date") return null

  if (toolName === "query_products" && Array.isArray(data.products)) {
    const products = data.products as Array<{
      id: string
      name: string
      price: number | string
      stock_quantity?: number
      colors?: string[]
      sizes?: string[]
      image_url?: string | null
    }>
    return (
      <div className="space-y-3">
        <p className="text-xs text-muted-foreground">Found {String(data.count)} product{Number(data.count) !== 1 ? "s" : ""}:</p>
        {products.slice(0, 4).map((p, i) => (
          <div key={i} className="bg-background rounded border overflow-hidden">
            {p.image_url && (
              <img
                src={p.image_url}
                alt={p.name}
                className="w-full h-32 object-cover"
                loading="lazy"
              />
            )}
            <div className="p-2 space-y-1.5">
              <div className="flex items-start justify-between gap-2">
                <span className="font-medium text-sm leading-tight">{p.name}</span>
                <span className="text-accent font-semibold text-sm shrink-0">£{p.price}</span>
              </div>
              {typeof p.stock_quantity === "number" && (
                <p className="text-xs text-muted-foreground">
                  {p.stock_quantity > 0 ? `${p.stock_quantity} in stock` : "Out of stock"}
                </p>
              )}
              {Array.isArray(p.sizes) && p.sizes.length > 0 && (
                <p className="text-xs text-muted-foreground">
                  Sizes: {p.sizes.join(", ")}
                </p>
              )}
              {Array.isArray(p.colors) && p.colors.length > 0 && (
                <p className="text-xs text-muted-foreground capitalize">
                  Colours: {p.colors.join(", ")}
                </p>
              )}
            </div>
          </div>
        ))}
      </div>
    )
  }

  if ((toolName === "create_order" || toolName === "create_order_high_value") && data.order_number) {
    return (
      <div className="p-3 bg-green-50 dark:bg-green-950/30 rounded border border-green-200 dark:border-green-900">
        <div className="flex items-center gap-2 text-green-700 dark:text-green-400 font-medium">
          <ShoppingCart className="h-4 w-4" />
          Order {String(data.order_number)} placed!
        </div>
        <p className="text-sm mt-1">Total: £{String(data.total)}</p>
      </div>
    )
  }

  if (toolName === "start_guest_login") {
    return (
      <GuestLoginPrompt
        email={data.email ? String(data.email) : undefined}
        name={data.name ? String(data.name) : undefined}
        onBeforeRedirect={onBeforeRedirect}
      />
    )
  }

  if (toolName === "initiate_agent_login" && data.redirect_url) {
    return (
      <div className="p-3 bg-card border border-border rounded-lg flex items-center justify-between gap-3">
        <span className="text-sm text-muted-foreground">One-time sign-in needed to continue.</span>
        <Button size="sm" onClick={() => window.location.assign(String(data.redirect_url))} className="gap-2">
          <LogIn className="h-4 w-4" />
          Sign in to continue
        </Button>
      </div>
    )
  }

  if (toolName === "schedule_delivery_reminder" && data.success) {
    return (
      <div className="p-3 bg-blue-50 dark:bg-blue-950/30 rounded border border-blue-200 dark:border-blue-900">
        <div className="flex items-center gap-2 text-blue-700 dark:text-blue-400 font-medium">
          <CalendarIcon className="h-4 w-4" />
          Reminder added to your Google Calendar
        </div>
        {data.html_link ? (
          <a href={String(data.html_link)} target="_blank" rel="noopener noreferrer" className="text-xs underline mt-1 inline-block">
            View event
          </a>
        ) : null}
      </div>
    )
  }

  return (
    <pre className="text-xs bg-background p-2 rounded border overflow-x-auto max-h-32">
      {JSON.stringify(output, null, 2)}
    </pre>
  )
}

// Renders agent text with two enhancements:
// - Markdown images ![alt](url) → <img>
// - Option lines "Label: A · B · C" → clickable buttons (one dimension at a time)
function renderMessageText(text: string, onSend: (t: string) => void): React.ReactNode {
  const imageRegex = /!\[([^\]]*)\]\((https?:\/\/[^)]+)\)/g
  const nodes: React.ReactNode[] = []
  let lastIndex = 0
  let imgMatch: RegExpExecArray | null
  let key = 0

  while ((imgMatch = imageRegex.exec(text)) !== null) {
    if (imgMatch.index > lastIndex) {
      nodes.push(renderTextSegment(text.slice(lastIndex, imgMatch.index), onSend, key++))
    }
    nodes.push(
      <img key={key++} src={imgMatch[2]} alt={imgMatch[1]}
        className="rounded-md my-2 max-w-full max-h-48 object-cover" loading="lazy" />
    )
    lastIndex = imgMatch.index + imgMatch[0].length
  }
  if (lastIndex < text.length) {
    nodes.push(renderTextSegment(text.slice(lastIndex), onSend, key++))
  }
  return <>{nodes}</>
}

function renderTextSegment(text: string, onSend: (t: string) => void, baseKey: number): React.ReactNode {
  // Matches "Label: A · B · C" optionally followed by " — question text"
  const optionLineRe = /^([A-Za-z][^:\n·]*?):\s*((?:[^·\n]+·){1,}[^·\n]+?)(?:\s*—[^\n]*)?\s*$/

  type Seg = { type: "text"; content: string } | { type: "options"; label: string; items: string[] }
  const segments: Seg[] = []

  for (const line of text.split("\n")) {
    const m = line.match(optionLineRe)
    if (m) {
      const items = m[2].split("·").map((s) => s.trim()).filter(Boolean)
      if (items.length >= 2) {
        segments.push({ type: "options", label: m[1].trim(), items })
        continue
      }
    }
    const last = segments[segments.length - 1]
    if (last?.type === "text") {
      last.content += "\n" + line
    } else {
      segments.push({ type: "text", content: line })
    }
  }

  return (
    <React.Fragment key={baseKey}>
      {segments.map((seg, i) =>
        seg.type === "text" ? (
          <span key={i} className="whitespace-pre-wrap">{seg.content}</span>
        ) : (
          <div key={i} className="my-2">
            <span className="text-sm text-muted-foreground">{seg.label}:</span>
            <div className="flex flex-wrap gap-1 mt-1">
              {seg.items.map((item) => (
                <button key={item} onClick={() => onSend(item)}
                  className="px-2 py-0.5 text-xs border rounded hover:bg-accent hover:text-accent-foreground hover:border-accent transition-colors">
                  {item}
                </button>
              ))}
            </div>
          </div>
        )
      )}
    </React.Fragment>
  )
}

function isToolInvocationPart(part: unknown): part is ToolInvocationPart {
  if (typeof part !== "object" || part === null || !("type" in part)) return false
  const type = (part as { type: unknown }).type
  return typeof type === "string" && (type === "dynamic-tool" || type.startsWith("tool-"))
}

const SUGGESTED_QUERIES = [
  "Show me dresses under £200",
  "What tops do you have in stock?",
  "I want to buy the Oxford Shirt in size M",
  "Check my recent orders",
]

export function AgentChat() {
  const [input, setInput] = useState("")
  const bottomRef = useRef<HTMLDivElement>(null)

  // Resuming after a guest sign-in redirect (lib/agent/chat-persistence.ts) —
  // consumed once, on first render only; later re-renders find this already
  // populated and skip straight past.
  const resumeRef = useRef<{ id: string; messages: UIMessage[]; wasResumed: boolean } | null>(null)
  if (resumeRef.current === null) {
    const persisted = consumePersistedAgentChat()
    resumeRef.current = persisted
      ? { id: persisted.id, messages: persisted.messages, wasResumed: true }
      : { id: crypto.randomUUID(), messages: [], wasResumed: false }
  }
  const hasSentResumeNudgeRef = useRef(false)

  const { messages, sendMessage, status, toolInterrupt } =
    useInterruptions((handler) =>
      useChat({
        id: resumeRef.current!.id,
        messages: resumeRef.current!.messages,
        // Without this, addToolResult() (which is all toolInterrupt.resume()
        // does — see @auth0/ai-vercel's useInterruptions) only updates local
        // state; it never actually sends the follow-up request that would
        // let resumeInterruptedTool (route.ts) poll again. That's what made
        // CIBA resume "stick" at continueInterruption:true until an
        // unrelated new message happened to be sent.
        sendAutomaticallyWhen: lastAssistantMessageIsCompleteWithToolCalls,
        transport: new DefaultChatTransport({
          api: "/api/agent",
          // Lets the initiate_agent_login tool build a return_to that lands
          // the shopper back where they were after signing in.
          body: () => ({ currentPageUrl: window.location.href }),
        }),
        onError: handler((err) => {
          console.error("[agent]", err)
          const msg = err.message ?? String(err)
          if (msg.includes("401") || msg.toLowerCase().includes("unauthorized")) {
            toast.error("Session expired — please sign in again.")
          } else {
            toast.error("Assistant error. Please try again.")
          }
        }),
      }),
    )

  // Passed down to GuestLoginPrompt — called right before any of its three
  // sign-in redirects navigate away, so the transcript survives the round trip.
  const handleBeforeRedirect = () => {
    persistAgentChatBeforeRedirect(resumeRef.current!.id, messages)
  }

  // After a guest sign-in redirect, the restored transcript above already
  // has the full pending order context (items, address, etc.) — this just
  // nudges the model to act on it now that the server sees a real session.
  useEffect(() => {
    if (!resumeRef.current?.wasResumed || hasSentResumeNudgeRef.current) return
    hasSentResumeNudgeRef.current = true
    sendMessage({ text: "I've signed in — please continue with my order." })
  }, [sendMessage])

  const isLoading = status === "streaming" || status === "submitted"

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!input.trim() || isLoading) return
    sendMessage({ text: input })
    setInput("")
  }

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [messages, isLoading])

  const interruptIsTokenVault = toolInterrupt && TokenVaultInterrupt.isInterrupt(toolInterrupt)
  // AuthorizationPendingInterrupt: normal "not approved yet" poll result.
  // AuthorizationPollingInterrupt: Auth0's "slow_down" — we (or a manual
  // retry) polled faster than request.interval allows. Both are just "keep
  // waiting" states from the UI's point of view, and both expose
  // nextRetryInterval() with the correct wait time for their case (the
  // assigned interval for the former, max(retryAfter, interval) for the
  // latter) — recompute the countdown from whichever one fires rather than
  // treating slow_down as an error.
  const interruptIsCIBAWaiting =
    toolInterrupt &&
    (AuthorizationPendingInterrupt.isInterrupt(toolInterrupt) ||
      AuthorizationPollingInterrupt.isInterrupt(toolInterrupt))
  const interruptIsCIBADenied =
    toolInterrupt &&
    (AccessDeniedInterrupt.isInterrupt(toolInterrupt) ||
      AuthorizationRequestExpiredInterrupt.isInterrupt(toolInterrupt))

  // Auto-retry countdown for CIBA polling — the interrupt carries the real
  // interval Auth0 assigned, so this reflects the actual next-poll timing
  // rather than a guess. cibaResumedRef guards against firing resume() more
  // than once for the same interrupt instance (e.g. React dev double-invoke).
  //
  // nextRetryInterval() only exists on the SDK's interrupt CLASSES — the
  // instance never reaches the client as one. Auth0Interrupt.toJSON() (used
  // to serialize it into the SSE error message) spreads only own data
  // properties, and useInterruptions() on the client rebuilds toolInterrupt
  // as a plain `{...parsedError, resume}` object with no prototype chain.
  // Calling toolInterrupt.nextRetryInterval?.() therefore always returns
  // undefined, silently falling back to a hardcoded 5s on every single
  // poll — which is what was driving Auth0's CIBA server to escalate
  // retryAfter into the thousands of seconds as a slow_down penalty. The
  // same data is still there as plain fields (matches the SDK's own
  // AuthorizationPollingInterrupt.nextRetryInterval() logic: retryAfter,
  // falling back to request.interval), so read those directly instead.
  const [cibaSecondsLeft, setCibaSecondsLeft] = useState<number | null>(null)
  const cibaResumedRef = useRef(false)

  useEffect(() => {
    if (!interruptIsCIBAWaiting || !toolInterrupt) {
      setCibaSecondsLeft(null)
      return
    }
    cibaResumedRef.current = false
    const cibaInterrupt = toolInterrupt as unknown as {
      retryAfter?: number
      request?: { interval?: number }
    }
    const interval = Number(cibaInterrupt.retryAfter) || Number(cibaInterrupt.request?.interval) || 5
    setCibaSecondsLeft(interval)
    const tick = setInterval(() => {
      setCibaSecondsLeft((prev) => (prev !== null && prev > 0 ? prev - 1 : 0))
    }, 1000)
    return () => clearInterval(tick)
  }, [toolInterrupt, interruptIsCIBAWaiting])

  useEffect(() => {
    if (cibaSecondsLeft === 0 && interruptIsCIBAWaiting && toolInterrupt && !cibaResumedRef.current) {
      cibaResumedRef.current = true
      toolInterrupt.resume()
    }
  }, [cibaSecondsLeft, interruptIsCIBAWaiting, toolInterrupt])

  return (
    <div className="flex flex-col h-full overflow-hidden">
      {/* Messages */}
      <ScrollArea className="flex-1 min-h-0 px-4 py-3">
        {messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center py-8 px-2">
            <Sparkles className="h-8 w-8 text-muted-foreground/40 mb-3" />
            <p className="text-sm text-muted-foreground mb-4">
              Ask me about products, check stock, or place an order
            </p>
            <div className="grid grid-cols-1 gap-2 w-full max-w-xs">
              {SUGGESTED_QUERIES.map((q, i) => (
                <Button
                  key={i}
                  variant="outline"
                  size="sm"
                  className="text-xs h-auto py-2 px-3 justify-start text-left"
                  onClick={() => sendMessage({ text: q })}
                >
                  {q}
                </Button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {messages.map((message) => (
              <div
                key={message.id}
                className={cn("flex gap-2", message.role === "user" ? "justify-end" : "justify-start")}
              >
                {message.role === "assistant" && (
                  <div className="flex-shrink-0 w-7 h-7 rounded-full bg-accent/10 flex items-center justify-center mt-0.5">
                    <Bot className="h-3.5 w-3.5 text-accent" />
                  </div>
                )}
                <div
                  className={cn(
                    "max-w-[85%] rounded-2xl px-3 py-2",
                    message.role === "user" ? "bg-primary text-primary-foreground" : "bg-muted",
                  )}
                >
                  {(message.parts as unknown[]).map((part, index) => {
                    if (
                      typeof part === "object" &&
                      part !== null &&
                      "type" in part &&
                      (part as { type: unknown }).type === "text" &&
                      "text" in part
                    ) {
                      return (
                        <div key={index} className="text-sm leading-relaxed">
                          {renderMessageText(
                            String((part as { text: unknown }).text),
                            (text) => { sendMessage({ text }); setInput("") },
                          )}
                        </div>
                      )
                    }
                    if (isToolInvocationPart(part)) {
                      return (
                        <ToolCallDisplay
                          key={index}
                          part={part}
                          onBeforeRedirect={handleBeforeRedirect}
                        />
                      )
                    }
                    return null
                  })}
                </div>
                {message.role === "user" && (
                  <div className="flex-shrink-0 w-7 h-7 rounded-full bg-primary flex items-center justify-center mt-0.5">
                    <User className="h-3.5 w-3.5 text-primary-foreground" />
                  </div>
                )}
              </div>
            ))}

            {interruptIsTokenVault && (
              <TokenVaultConsent
                interrupt={toolInterrupt}
                onFinish={() => toolInterrupt?.resume()}
                connectWidget={{
                  icon: <CalendarIcon className="h-5 w-5" />,
                  title: "Connect Google Calendar",
                  description: "Authorize MAISON to add the delivery reminder to your calendar.",
                  action: { label: "Connect" },
                }}
              />
            )}

            {interruptIsCIBAWaiting && (
              <div className="flex gap-2 justify-start">
                <div className="flex-shrink-0 w-7 h-7 rounded-full bg-accent/10 flex items-center justify-center mt-0.5">
                  <Bot className="h-3.5 w-3.5 text-accent" />
                </div>
                <div className="bg-muted rounded-2xl px-3 py-3 max-w-[85%]">
                  <div className="flex items-center gap-2 font-medium text-sm mb-2">
                    <Mail className="h-4 w-4" />
                    Purchase approval required
                  </div>
                  <p className="text-xs text-muted-foreground mb-3">
                    An approval email has been sent. This checks automatically — no need to do
                    anything once you&apos;ve approved it.
                  </p>
                  {/* No manual "check now" — Auth0 rejects polling faster
                      than the assigned interval (AuthorizationPollingInterrupt,
                      "slow_down"), which the effects above already handle by
                      extending the countdown to nextRetryInterval() rather
                      than erroring. A manual button would just reintroduce
                      the same race. */}
                  {cibaSecondsLeft !== null && (
                    <span className="text-xs text-muted-foreground">
                      Checking again in {cibaSecondsLeft}s…
                    </span>
                  )}
                </div>
              </div>
            )}

            {interruptIsCIBADenied && (
              <div className="flex gap-2 justify-start">
                <div className="flex-shrink-0 w-7 h-7 rounded-full bg-accent/10 flex items-center justify-center mt-0.5">
                  <Bot className="h-3.5 w-3.5 text-accent" />
                </div>
                <div className="bg-muted rounded-2xl px-3 py-3 max-w-[85%]">
                  <div className="flex items-center gap-2 font-medium text-sm text-destructive">
                    <XCircle className="h-4 w-4" />
                    Purchase declined or expired
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">
                    The approval request was denied or timed out.
                  </p>
                </div>
              </div>
            )}

            {isLoading && messages[messages.length - 1]?.role === "user" && (
              <div className="flex gap-2">
                <div className="flex-shrink-0 w-7 h-7 rounded-full bg-accent/10 flex items-center justify-center">
                  <Bot className="h-3.5 w-3.5 text-accent" />
                </div>
                <div className="bg-muted rounded-2xl px-3 py-2">
                  <div className="flex items-center gap-2 text-sm text-muted-foreground">
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    Thinking…
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
          <div ref={bottomRef} />
      </ScrollArea>

      {/* Input */}
      <div className="border-t px-4 py-3 flex-shrink-0">
        <form onSubmit={handleSubmit} className="flex gap-2">
          <Input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about products or place an order…"
            disabled={isLoading}
            className="flex-1 text-sm"
          />
          <Button type="submit" size="icon" disabled={isLoading || !input.trim()}>
            {isLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
          </Button>
        </form>
      </div>
    </div>
  )
}
