"use client"

import { useState } from "react"
import { useChat } from "@ai-sdk/react"
import { DefaultChatTransport } from "ai"
import { useInterruptions } from "@auth0/ai-vercel/react"
import {
  TokenVaultInterrupt,
  AuthorizationPendingInterrupt,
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
  Clock,
} from "lucide-react"
import { cn } from "@/lib/utils"
import { TokenVaultConsent } from "@/components/auth0-ai/TokenVault"

interface ToolInvocationPart {
  type: "tool-invocation"
  toolName: string
  toolCallId: string
  state: string
  args?: unknown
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
}

const TOOL_ICONS: Record<string, React.ReactNode> = {
  query_products: <Search className="h-3 w-3" />,
  check_stock: <Package className="h-3 w-3" />,
  create_order: <ShoppingCart className="h-3 w-3" />,
  create_order_high_value: <ShoppingCart className="h-3 w-3" />,
  get_order_status: <Package className="h-3 w-3" />,
  get_customer_orders: <Package className="h-3 w-3" />,
  schedule_delivery_reminder: <CalendarIcon className="h-3 w-3" />,
}

function ToolCallDisplay({ part }: { part: ToolInvocationPart }) {
  const { toolName, state, args, output } = part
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
            .filter(([, v]) => v !== undefined && v !== null)
            .map(([k, v]) => (
              <span key={k} className="mr-3">
                <span className="font-medium">{k}:</span> {String(v).slice(0, 50)}
              </span>
            ))}
        </div>
      ) : null}
      {state === "output-available" && output != null && (
        <div className="mt-2 text-sm">
          <ToolOutputDisplay output={output} toolName={toolName} />
        </div>
      )}
    </div>
  )
}

function ToolOutputDisplay({ output, toolName }: { output: unknown; toolName: string }) {
  if (!output || typeof output !== "object") return null
  const data = output as Record<string, unknown>

  if (toolName === "query_products" && Array.isArray(data.products)) {
    const products = data.products as Array<{ name: string; price: number | string; stock_quantity?: number }>
    return (
      <div className="space-y-2">
        <p className="text-muted-foreground">Found {String(data.count)} products:</p>
        {products.slice(0, 3).map((p, i) => (
          <div key={i} className="flex items-center justify-between p-2 bg-background rounded border">
            <span className="font-medium">{p.name}</span>
            <div className="flex items-center gap-2">
              <span className="text-accent font-semibold">£{p.price}</span>
              {typeof p.stock_quantity === "number" && (
                <Badge variant="outline" className="text-xs">
                  {p.stock_quantity > 0 ? `${p.stock_quantity} in stock` : "Out of stock"}
                </Badge>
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

function isToolInvocationPart(part: unknown): part is ToolInvocationPart {
  return (
    typeof part === "object" &&
    part !== null &&
    "type" in part &&
    (part as { type: string }).type === "tool-invocation"
  )
}

const SUGGESTED_QUERIES = [
  "Show me dresses under £200",
  "What tops do you have in stock?",
  "I want to buy the Oxford Shirt in size M",
  "Check my recent orders",
]

export function AgentChat() {
  const [input, setInput] = useState("")
  const { messages, sendMessage, status, toolInterrupt } =
    useInterruptions((handler) =>
      useChat({
        transport: new DefaultChatTransport({ api: "/api/agent" }),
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

  const isLoading = status === "streaming" || status === "submitted"

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!input.trim() || isLoading) return
    sendMessage({ text: input })
    setInput("")
  }

  const interruptIsTokenVault = toolInterrupt && TokenVaultInterrupt.isInterrupt(toolInterrupt)
  const interruptIsCIBAPending = toolInterrupt && AuthorizationPendingInterrupt.isInterrupt(toolInterrupt)
  const interruptIsCIBADenied =
    toolInterrupt &&
    (AccessDeniedInterrupt.isInterrupt(toolInterrupt) ||
      AuthorizationRequestExpiredInterrupt.isInterrupt(toolInterrupt))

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
                        <div key={index} className="whitespace-pre-wrap text-sm leading-relaxed">
                          {String((part as { text: unknown }).text)}
                        </div>
                      )
                    }
                    if (isToolInvocationPart(part)) {
                      return <ToolCallDisplay key={index} part={part} />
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

            {interruptIsCIBAPending && (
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
                    An approval email has been sent. Once you&apos;ve approved the purchase, click
                    below to continue.
                  </p>
                  <Button size="sm" onClick={() => toolInterrupt!.resume()}>
                    <Clock className="h-3.5 w-3.5 mr-1.5" />
                    I approved it — continue
                  </Button>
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
