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
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent } from "@/components/ui/card"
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
        {state === "input-streaming" || state === "input-available" ? (
          <Loader2 className="h-3 w-3 animate-spin text-muted-foreground" />
        ) : null}
      </div>

      {args && typeof args === "object" && (
        <div className="text-xs text-muted-foreground mb-2">
          {Object.entries(args as Record<string, unknown>)
            .filter(([, v]) => v !== undefined && v !== null)
            .map(([k, v]) => (
              <span key={k} className="mr-3">
                <span className="font-medium">{k}:</span> {String(v).slice(0, 50)}
              </span>
            ))}
        </div>
      )}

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
    const products = data.products as Array<{
      name: string
      price: number | string
      stock_quantity?: number
    }>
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

  if (toolName === "create_order" && data.order_number) {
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
        {data.html_link && (
          <a
            href={String(data.html_link)}
            target="_blank"
            rel="noopener noreferrer"
            className="text-xs underline mt-1 inline-block"
          >
            View event
          </a>
        )}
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

export default function AgentPage() {
  const [input, setInput] = useState("")
  const { messages, sendMessage, status, toolInterrupt, resumeInterruption } =
    useInterruptions((handler) =>
      useChat({
        transport: new DefaultChatTransport({ api: "/api/agent" }),
        onError: handler((err) => {
          console.error(err)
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

  const suggestedQueries = [
    "Show me some dresses under £200",
    "What tops do you have in stock?",
    "I want to buy the Oxford Shirt in size M",
    "Set a reminder for my last order's delivery on Friday",
  ]

  const interruptIsTokenVault =
    toolInterrupt && TokenVaultInterrupt.isInterrupt(toolInterrupt)
  const interruptIsCIBAPending =
    toolInterrupt && AuthorizationPendingInterrupt.isInterrupt(toolInterrupt)
  const interruptIsCIBADenied =
    toolInterrupt &&
    (AccessDeniedInterrupt.isInterrupt(toolInterrupt) ||
      AuthorizationRequestExpiredInterrupt.isInterrupt(toolInterrupt))

  return (
    <div className="container mx-auto px-4 py-8 max-w-4xl">
      <div className="text-center mb-8">
        <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-accent/10 mb-4">
          <Bot className="h-8 w-8 text-accent" />
        </div>
        <h1 className="text-3xl font-semibold mb-2">AI Shopping Assistant</h1>
        <p className="text-muted-foreground max-w-lg mx-auto">
          I can help you browse our fashion collection, check stock availability,
          place orders, and even add a delivery reminder to your Google Calendar.
        </p>
      </div>

      <Card className="border-2">
        <CardContent className="p-0">
          <ScrollArea className="h-[500px] p-4">
            {messages.length === 0 ? (
              <div className="flex flex-col items-center justify-center h-full text-center px-4">
                <Sparkles className="h-12 w-12 text-muted-foreground/50 mb-4" />
                <p className="text-muted-foreground mb-6">
                  Start a conversation to explore our collection
                </p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 w-full max-w-lg">
                  {suggestedQueries.map((query, i) => (
                    <Button
                      key={i}
                      variant="outline"
                      className="text-sm h-auto py-3 px-4 justify-start text-left"
                      onClick={() => sendMessage({ text: query })}
                    >
                      {query}
                    </Button>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                {messages.map((message) => (
                  <div
                    key={message.id}
                    className={cn(
                      "flex gap-3",
                      message.role === "user" ? "justify-end" : "justify-start",
                    )}
                  >
                    {message.role === "assistant" && (
                      <div className="flex-shrink-0 w-8 h-8 rounded-full bg-accent/10 flex items-center justify-center">
                        <Bot className="h-4 w-4 text-accent" />
                      </div>
                    )}

                    <div
                      className={cn(
                        "max-w-[80%] rounded-2xl px-4 py-3",
                        message.role === "user"
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted",
                      )}
                    >
                      {message.parts.map((part, index) => {
                        if (part.type === "text") {
                          return (
                            <div key={index} className="whitespace-pre-wrap text-sm leading-relaxed">
                              {part.text}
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
                      <div className="flex-shrink-0 w-8 h-8 rounded-full bg-primary flex items-center justify-center">
                        <User className="h-4 w-4 text-primary-foreground" />
                      </div>
                    )}
                  </div>
                ))}

                {interruptIsTokenVault && (
                  <TokenVaultConsent
                    interrupt={toolInterrupt}
                    onFinish={() => resumeInterruption?.()}
                    connectWidget={{
                      icon: <CalendarIcon className="h-5 w-5" />,
                      title: "Connect Google Calendar",
                      description:
                        "Authorize MAISON to add the delivery reminder to your calendar.",
                      action: { label: "Connect" },
                    }}
                  />
                )}

                {interruptIsCIBAPending && (
                  <div className="flex gap-3 justify-start">
                    <div className="flex-shrink-0 w-8 h-8 rounded-full bg-accent/10 flex items-center justify-center">
                      <Bot className="h-4 w-4 text-accent" />
                    </div>
                    <div className="bg-muted rounded-2xl px-4 py-4 max-w-[80%]">
                      <div className="flex items-center gap-2 font-medium text-sm mb-2">
                        <Mail className="h-4 w-4" />
                        Purchase approval required
                      </div>
                      <p className="text-sm text-muted-foreground mb-3">
                        An approval email has been sent to your account. Once you&apos;ve
                        approved the purchase, click the button below to continue.
                      </p>
                      <Button
                        size="sm"
                        onClick={() => toolInterrupt!.resume()}
                      >
                        <Clock className="h-4 w-4 mr-2" />
                        I approved it — continue
                      </Button>
                    </div>
                  </div>
                )}

                {interruptIsCIBADenied && (
                  <div className="flex gap-3 justify-start">
                    <div className="flex-shrink-0 w-8 h-8 rounded-full bg-accent/10 flex items-center justify-center">
                      <Bot className="h-4 w-4 text-accent" />
                    </div>
                    <div className="bg-muted rounded-2xl px-4 py-4 max-w-[80%]">
                      <div className="flex items-center gap-2 font-medium text-sm text-destructive">
                        <XCircle className="h-4 w-4" />
                        Purchase declined or expired
                      </div>
                      <p className="text-sm text-muted-foreground mt-1">
                        The approval request was denied or timed out. Let me know if
                        you&apos;d like to try again.
                      </p>
                    </div>
                  </div>
                )}

                {isLoading && messages[messages.length - 1]?.role === "user" && (
                  <div className="flex gap-3">
                    <div className="flex-shrink-0 w-8 h-8 rounded-full bg-accent/10 flex items-center justify-center">
                      <Bot className="h-4 w-4 text-accent" />
                    </div>
                    <div className="bg-muted rounded-2xl px-4 py-3">
                      <div className="flex items-center gap-2 text-sm text-muted-foreground">
                        <Loader2 className="h-4 w-4 animate-spin" />
                        Thinking...
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </ScrollArea>

          <div className="border-t p-4">
            <form onSubmit={handleSubmit} className="flex gap-2">
              <Input
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder="Ask about products, check stock, or place an order..."
                disabled={isLoading}
                className="flex-1"
              />
              <Button type="submit" disabled={isLoading || !input.trim()}>
                {isLoading ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Send className="h-4 w-4" />
                )}
              </Button>
            </form>
            <p className="text-xs text-muted-foreground mt-2 text-center">
              First-party MCP tools + Google Calendar via Auth0 Token Vault
            </p>
          </div>
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mt-8">
        <Card>
          <CardContent className="p-4">
            <Search className="h-6 w-6 text-accent mb-2" />
            <h3 className="font-medium mb-1">Browse Products</h3>
            <p className="text-sm text-muted-foreground">
              Search by category, price range, or keywords to find what you need
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <ShoppingCart className="h-6 w-6 text-accent mb-2" />
            <h3 className="font-medium mb-1">Place Orders</h3>
            <p className="text-sm text-muted-foreground">
              Complete purchases through MCP, with token-exchanged DPoP credentials
            </p>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-4">
            <CalendarIcon className="h-6 w-6 text-accent mb-2" />
            <h3 className="font-medium mb-1">Calendar Reminders</h3>
            <p className="text-sm text-muted-foreground">
              Add a delivery reminder to your Google Calendar via Auth0 Token Vault
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
