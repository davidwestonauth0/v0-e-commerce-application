"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import Script from "next/script"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import {
  CheckCircle2,
  ExternalLink,
  KeyRound,
  Package,
  RotateCcw,
  Send,
  ShieldCheck,
  ShoppingBag,
  Sparkles,
  Terminal,
} from "lucide-react"

interface Product {
  id: string
  name: string
  price: number
  sku?: string
}

interface TokenSession {
  connected: boolean
  mode?: "standard" | "streamlined" | "guest"
  claims?: Record<string, unknown>
  tokenPreview?: string
}

interface LogEntry {
  id: number
  timestamp: string
  title: string
  status: number
  payload: unknown
}

interface OrderSummary {
  id?: string
  order_number?: string
  status?: string
  total?: number
  created_at?: string
}

type MessageWidget =
  | { type: "products"; products: Product[] }
  | { type: "auth_prompt"; showStreamlined?: boolean }
  | { type: "orders"; orders: OrderSummary[] }
  | { type: "order_confirmed"; order: OrderSummary; mode: string }
  | { type: "json"; label: string; data: unknown }

interface ChatMessage {
  id: number
  role: "user" | "assistant"
  text: string
  timestamp: string
  widget?: MessageWidget
}

declare global {
  interface Window {
    google?: {
      accounts?: {
        id?: {
          initialize: (opts: {
            client_id: string
            callback: (resp: { credential: string }) => void
          }) => void
          renderButton: (el: HTMLElement, opts: Record<string, unknown>) => void
        }
      }
    }
  }
}

function GoogleSignInSlot({
  googleClientId,
  scriptReady,
  onCredential,
}: {
  googleClientId: string
  scriptReady: boolean
  onCredential: (jwt: string) => void
}) {
  const containerRef = useRef<HTMLDivElement | null>(null)

  useEffect(() => {
    if (!googleClientId || !scriptReady || !containerRef.current || !window.google?.accounts?.id) {
      return
    }
    containerRef.current.innerHTML = ""
    window.google.accounts.id.initialize({
      client_id: googleClientId,
      callback: ({ credential }) => onCredential(credential),
    })
    window.google.accounts.id.renderButton(containerRef.current, {
      theme: "outline",
      size: "medium",
      text: "signin_with",
      width: 240,
    })
  }, [googleClientId, scriptReady, onCredential])

  if (!googleClientId) {
    return (
      <p className="text-xs text-muted-foreground">
        Set <code>NEXT_PUBLIC_UCP_DEMO_GOOGLE_CLIENT_ID</code> to render Sign in with Google, or paste a Google ID token below.
      </p>
    )
  }

  return <div ref={containerRef} />
}

export function UcpDemoClient({
  googleClientId,
  initialError,
}: {
  googleClientId: string
  initialError?: string
}) {
  const [session, setSession] = useState<TokenSession>({ connected: false })
  const [products, setProducts] = useState<Product[]>([])
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null)
  const [googleScriptReady, setGoogleScriptReady] = useState(false)
  const [googleAssertion, setGoogleAssertion] = useState("")
  const [guestEmail, setGuestEmail] = useState("guest.shopper@example.com")
  const [promptInput, setPromptInput] = useState("")
  const [busy, setBusy] = useState<string | null>(null)
  const [logs, setLogs] = useState<LogEntry[]>([])
  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 1,
      role: "assistant",
      timestamp: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }),
      text: "Hi! I'm your Maison AI Shopping Assistant powered by Auth for UCP. Pick a prompt below to browse products, link your account (Standard OAuth or Google Streamlined Linking), check orders, or complete checkout.",
    },
  ])
  const chatEndRef = useRef<HTMLDivElement | null>(null)
  const didInitRef = useRef(false)

  const nowTime = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })

  const addLog = (title: string, status: number, payload: unknown) => {
    setLogs((prev) => [
      { id: Date.now() + Math.random(), timestamp: new Date().toLocaleTimeString(), title, status, payload },
      ...prev,
    ])
  }

  const pushMessage = (role: "user" | "assistant", text: string, widget?: MessageWidget) => {
    setMessages((prev) => [
      ...prev,
      { id: Date.now() + Math.random(), role, text, timestamp: nowTime(), widget },
    ])
  }

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [messages])

  useEffect(() => {
    if (didInitRef.current) return
    didInitRef.current = true

    fetch("/api/products?limit=6")
      .then((r) => r.json())
      .then((json: { data?: Product[] }) => {
        const list = json.data ?? []
        setProducts(list)
        if (list[0]) setSelectedProduct(list[0])
      })
      .catch(() => {})

    fetch("/api/ucp-demo/token", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : { connected: false }))
      .then((tok: TokenSession) => {
        setSession(tok)
        if (tok.connected) {
          pushMessage(
            "assistant",
            `You're connected to Maison via ${
              tok.mode === "standard"
                ? "Standard Account Linking (OAuth 2.0 + PKCE)"
                : tok.mode === "streamlined"
                  ? "Google Streamlined Account Linking (jwt-bearer)"
                  : "Guest Checkout (M2M)"
            }. Try asking me to check your orders or buy an item!`,
          )
        }
      })
      .catch(() => {})

    if (initialError) {
      addLog("OAuth Callback Error", 400, { error: initialError })
      pushMessage("assistant", `Account linking returned an error: ${initialError}`)
    }
  }, [initialError])

  const handleGoogleCredential = (credential: string) => {
    setGoogleAssertion(credential)
    addLog("Google ID Token Received", 200, { preview: `${credential.slice(0, 24)}…` })
    pushMessage(
      "assistant",
      "Got your signed Google ID token! Click check, get, or create in the Streamlined Linking card to exchange it at Auth0 with zero browser redirect.",
    )
  }

  const runStreamlined = async (intent: "check" | "get" | "create") => {
    if (!googleAssertion) return
    setBusy(`streamlined-${intent}`)
    try {
      const res = await fetch("/api/ucp-demo/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "streamlined", assertion: googleAssertion, intent }),
      })
      const data = await res.json()
      addLog(`Streamlined Linking (intent=${intent})`, res.status, data)
      if (data.session) {
        setSession(data.session)
        pushMessage(
          "assistant",
          `Google Streamlined Linking (intent=${intent}) succeeded! I now have a real UCP shopper token — ready to check orders or place an authenticated checkout.`,
        )
      } else {
        pushMessage(
          "assistant",
          `Streamlined Linking (intent=${intent}) responded with HTTP ${res.status}:`,
          { type: "json", label: `intent=${intent} response`, data },
        )
      }
    } finally {
      setBusy(null)
    }
  }

  const runGuestM2M = async (): Promise<boolean> => {
    setBusy("guest")
    try {
      const res = await fetch("/api/ucp-demo/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "guest" }),
      })
      const data = await res.json()
      addLog("Guest M2M Token (client_credentials)", res.status, data)
      if (data.session) {
        setSession(data.session)
        return true
      }
      pushMessage("assistant", `Guest M2M token request failed (HTTP ${res.status}).`, {
        type: "json",
        label: "Auth0 Error",
        data,
      })
      return false
    } finally {
      setBusy(null)
    }
  }

  const resetToken = async () => {
    await fetch("/api/ucp-demo/token", { method: "DELETE" })
    setSession({ connected: false })
    addLog("Reset Agent Token", 200, { connected: false })
    pushMessage("assistant", "Agent token cleared. You're back to an unauthenticated session.")
  }

  const promptBrowse = () => {
    pushMessage("user", "Show me what's in Maison's collection")
    if (products.length === 0) {
      pushMessage("assistant", "I couldn't load the product catalog right now. Please try again.")
      return
    }
    pushMessage(
      "assistant",
      "Here are a few pieces from Maison. Click any item to buy it directly through UCP:",
      { type: "products", products },
    )
  }

  const promptDiscovery = async () => {
    pushMessage("user", "Inspect Maison's UCP discovery metadata")
    setBusy("discovery")
    try {
      const res = await fetch("/api/ucp-demo/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "discovery" }),
      })
      const data = await res.json()
      addLog("RFC 9728 Discovery + 401 Challenge", res.status, data)
      pushMessage(
        "assistant",
        "I probed /api/ucp/orders without a token (got HTTP 401 + WWW-Authenticate) and fetched /.well-known/oauth-protected-resource/ucp:",
        { type: "json", label: "RFC 9728 Discovery", data },
      )
    } finally {
      setBusy(null)
    }
  }

  const promptLinkAccount = (showStreamlined = false) => {
    pushMessage(
      "user",
      showStreamlined
        ? "Connect my Maison account with Google (Streamlined Linking)"
        : "Link my Maison account",
    )
    pushMessage(
      "assistant",
      showStreamlined
        ? "Sign in with Google below to get a real Google ID token, then exchange it via Auth0's jwt-bearer Streamlined Linking grant (no Auth0 redirect):"
        : "Choose how you'd like to link your Maison account — Standard OAuth (with Auth0 consent) or Google Streamlined Linking:",
      { type: "auth_prompt", showStreamlined },
    )
  }

  const promptOrders = async () => {
    pushMessage("user", "Check my recent Maison orders")
    if (!session.connected) {
      setBusy("discovery")
      try {
        const disc = await fetch("/api/ucp-demo/action", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "discovery" }),
        })
        addLog("Unauthenticated Probe -> 401 Challenge", disc.status, await disc.json())
      } finally {
        setBusy(null)
      }
      pushMessage(
        "assistant",
        "Maison returned a 401 challenge requiring dev.ucp.shopping.order:read. Link your Maison account below so I can fetch your orders:",
        { type: "auth_prompt", showStreamlined: false },
      )
      return
    }

    setBusy("orders")
    try {
      const res = await fetch("/api/ucp-demo/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "orders" }),
      })
      const json = await res.json()
      addLog("GET /api/ucp/orders", res.status, json)
      if (res.ok) {
        const orders: OrderSummary[] = json.data?.data ?? json.data ?? []
        pushMessage(
          "assistant",
          orders.length > 0
            ? `Found ${orders.length} order(s) via UCP → OBO + DPoP → /api/orders:`
            : "Your account is linked, and you don't have any orders yet. Want me to buy something?",
          orders.length > 0 ? { type: "orders", orders } : undefined,
        )
      } else {
        pushMessage(
          "assistant",
          `Maison rejected GET /api/ucp/orders (HTTP ${res.status}): ${json.data?.message || json.data?.error || "Access denied"}`,
          session.mode === "guest" ? { type: "auth_prompt", showStreamlined: false } : undefined,
        )
      }
    } finally {
      setBusy(null)
    }
  }

  const executeCheckout = async (product: Product, modeOverride?: "guest") => {
    setBusy("checkout")
    try {
      const res = await fetch("/api/ucp-demo/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "checkout",
          payload: {
            email: (modeOverride ?? session.mode) === "guest" ? guestEmail : undefined,
            items: [
              {
                product_id: product.id,
                product_name: product.name,
                product_sku: product.sku ?? product.id,
                unit_price: Number(product.price),
                quantity: 1,
              },
            ],
            shipping_address: {
              first_name: "Alex",
              last_name: "Morgan",
              address_line1: "10 Downing Street",
              city: "London",
              state: "Greater London",
              postal_code: "SW1A 2AA",
              country: "GB",
            },
          },
        }),
      })
      const json = await res.json()
      addLog("POST /api/ucp/checkout", res.status, json)
      if (res.ok) {
        const order: OrderSummary = json.data?.data ?? json.data ?? {}
        const mode: string = json.data?.mode ?? modeOverride ?? session.mode ?? "shopper"
        pushMessage(
          "assistant",
          mode === "guest"
            ? `Done! I placed a guest order for ${product.name} using an M2M client_credentials token.`
            : `Done! I bought ${product.name} on your behalf via UCP → OBO Token Exchange + DPoP → /api/orders.`,
          { type: "order_confirmed", order, mode },
        )
      } else {
        pushMessage("assistant", `Checkout failed (HTTP ${res.status}):`, {
          type: "json",
          label: "Checkout Error",
          data: json,
        })
      }
    } finally {
      setBusy(null)
    }
  }

  const promptBuyProduct = async (product: Product | null, asGuest = false) => {
    const item = product ?? selectedProduct ?? products[0]
    if (!item) {
      pushMessage("assistant", "No products loaded yet — try refreshing the page.")
      return
    }
    setSelectedProduct(item)
    pushMessage(
      "user",
      asGuest
        ? `Buy the ${item.name} (£${Number(item.price).toFixed(2)}) as a guest`
        : `Buy the ${item.name} (£${Number(item.price).toFixed(2)}) for me`,
    )

    if (asGuest) {
      const ok = await runGuestM2M()
      if (ok) await executeCheckout(item, "guest")
      return
    }

    if (!session.connected) {
      pushMessage(
        "assistant",
        `I can buy the ${item.name} for you! Link your Maison account below for authenticated checkout (or choose Guest M2M):`,
        { type: "auth_prompt", showStreamlined: false },
      )
      return
    }

    await executeCheckout(item)
  }

  const handleFreeTextSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    const q = promptInput.trim()
    if (!q || busy !== null) return
    setPromptInput("")
    const lower = q.toLowerCase()

    if (lower.includes("discover") || lower.includes("metadata") || lower.includes("well-known")) {
      await promptDiscovery()
    } else if (lower.includes("google") || lower.includes("streamline")) {
      promptLinkAccount(true)
    } else if (lower.includes("link") || lower.includes("sign in") || lower.includes("login")) {
      promptLinkAccount(false)
    } else if (lower.includes("order") || lower.includes("history")) {
      await promptOrders()
    } else if (lower.includes("guest")) {
      await promptBuyProduct(selectedProduct, true)
    } else if (lower.includes("buy") || lower.includes("checkout") || lower.includes("purchase")) {
      await promptBuyProduct(selectedProduct, false)
    } else if (lower.includes("browse") || lower.includes("product") || lower.includes("shop") || lower.includes("collection")) {
      promptBrowse()
    } else {
      pushMessage("user", q)
      pushMessage(
        "assistant",
        "I'm a UCP demo assistant! Try one of the quick prompts below — browse products, link your account, check orders, or buy an item.",
      )
    }
  }

  const featuredName = selectedProduct?.name ?? "Maison item"

  return (
    <div className="container mx-auto px-4 py-6 max-w-6xl">
      {googleClientId && (
        <Script
          src="https://accounts.google.com/gsi/client"
          strategy="afterInteractive"
          onLoad={() => setGoogleScriptReady(true)}
        />
      )}

      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
        <div className="flex items-center gap-3">
          <div className="h-10 w-10 rounded-full bg-primary text-primary-foreground flex items-center justify-center">
            <Sparkles className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-semibold">Maison AI Shopping Assistant</h1>
            <p className="text-xs text-muted-foreground">
              Simulated External Agent · Auth for UCP (Standard OAuth, Google Streamlined Linking, Guest M2M)
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Badge variant={session.connected ? "default" : "secondary"} className="gap-1">
            <ShieldCheck className="h-3.5 w-3.5" />
            {session.connected ? `Linked (${session.mode})` : "Not Linked"}
          </Badge>
          <Button variant="outline" size="sm" asChild>
            <Link href="/account" className="gap-1">
              /account <ExternalLink className="h-3 w-3" />
            </Link>
          </Button>
          {session.connected && (
            <Button variant="ghost" size="sm" onClick={resetToken} className="gap-1">
              <RotateCcw className="h-3.5 w-3.5" /> Reset
            </Button>
          )}
        </div>
      </div>

      {/* Main Split Layout: Chat Left, Protocol Inspector Right */}
      <div className="grid gap-6 lg:grid-cols-12">
        {/* Chat Column */}
        <Card className="lg:col-span-7 flex flex-col h-[720px]">
          <CardContent className="flex-1 overflow-y-auto p-4 space-y-4">
            {messages.map((msg) => (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === "user" ? "items-end" : "items-start"}`}
              >
                <div
                  className={`max-w-[90%] rounded-2xl px-4 py-2.5 text-sm ${
                    msg.role === "user"
                      ? "bg-primary text-primary-foreground rounded-br-sm"
                      : "bg-muted text-foreground rounded-bl-sm"
                  }`}
                >
                  <p>{msg.text}</p>

                  {/* Inline Product Cards */}
                  {msg.widget?.type === "products" && (
                    <div className="grid gap-2 mt-3 sm:grid-cols-2">
                      {msg.widget.products.map((p) => (
                        <div
                          key={p.id}
                          className="rounded-lg border bg-background p-3 flex flex-col justify-between gap-2 text-foreground"
                        >
                          <div>
                            <p className="font-medium text-xs line-clamp-1">{p.name}</p>
                            <p className="text-xs text-muted-foreground">
                              £{Number(p.price).toFixed(2)}
                            </p>
                          </div>
                          <div className="flex gap-1.5">
                            <Button
                              size="sm"
                              className="h-7 text-xs flex-1"
                              disabled={busy !== null}
                              onClick={() => promptBuyProduct(p, false)}
                            >
                              Buy
                            </Button>
                            <Button
                              size="sm"
                              variant="outline"
                              className="h-7 text-xs"
                              disabled={busy !== null}
                              onClick={() => promptBuyProduct(p, true)}
                            >
                              Guest
                            </Button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Inline Account Linking Card */}
                  {msg.widget?.type === "auth_prompt" && (
                    <div className="mt-3 space-y-3 rounded-lg border bg-background p-3 text-foreground">
                      <div className="flex flex-wrap gap-2">
                        <Button size="sm" asChild className="gap-1.5">
                          <a href="/api/ucp-demo/authorize">
                            <KeyRound className="h-3.5 w-3.5" />
                            Standard Account Linking (OAuth)
                          </a>
                        </Button>
                        <Button
                          size="sm"
                          variant="secondary"
                          disabled={busy !== null}
                          onClick={() => promptBuyProduct(selectedProduct, true)}
                        >
                          Checkout as Guest (M2M)
                        </Button>
                      </div>

                      <div className="border-t pt-3 space-y-2">
                        <p className="text-xs font-medium">
                          Or Google Streamlined Account Linking (jwt-bearer · no Auth0 redirect):
                        </p>
                        <GoogleSignInSlot
                          googleClientId={googleClientId}
                          scriptReady={googleScriptReady}
                          onCredential={handleGoogleCredential}
                        />
                        <Input
                          placeholder="Or paste Google ID token (JWT)..."
                          value={googleAssertion}
                          onChange={(e) => setGoogleAssertion(e.target.value)}
                          className="h-8 text-xs font-mono"
                        />
                        <div className="flex gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs"
                            disabled={!googleAssertion || busy !== null}
                            onClick={() => runStreamlined("check")}
                          >
                            intent=check
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            className="h-7 text-xs"
                            disabled={!googleAssertion || busy !== null}
                            onClick={() => runStreamlined("get")}
                          >
                            intent=get
                          </Button>
                          <Button
                            size="sm"
                            className="h-7 text-xs"
                            disabled={!googleAssertion || busy !== null}
                            onClick={() => runStreamlined("create")}
                          >
                            intent=create
                          </Button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Inline Order History */}
                  {msg.widget?.type === "orders" && (
                    <div className="mt-3 space-y-2">
                      {msg.widget.orders.slice(0, 5).map((o, idx) => (
                        <div
                          key={o.id ?? o.order_number ?? idx}
                          className="rounded-lg border bg-background p-2.5 text-xs flex items-center justify-between text-foreground"
                        >
                          <div className="flex items-center gap-2">
                            <Package className="h-3.5 w-3.5 text-muted-foreground" />
                            <span className="font-mono font-medium">
                              {o.order_number ?? o.id ?? "Order"}
                            </span>
                            {o.status && <Badge variant="secondary">{o.status}</Badge>}
                          </div>
                          {o.total !== undefined && (
                            <span className="font-semibold">£{Number(o.total).toFixed(2)}</span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Inline Order Confirmation */}
                  {msg.widget?.type === "order_confirmed" && (
                    <div className="mt-3 rounded-lg border bg-background p-3 text-xs text-foreground space-y-1.5">
                      <div className="flex items-center gap-1.5 text-green-600 font-semibold">
                        <CheckCircle2 className="h-4 w-4" />
                        Order Confirmed ({msg.widget.mode})
                      </div>
                      <p className="font-mono">
                        Order: {msg.widget.order.order_number ?? msg.widget.order.id ?? "Created"}
                      </p>
                      {msg.widget.order.total !== undefined && (
                        <p>Total: £{Number(msg.widget.order.total).toFixed(2)}</p>
                      )}
                      {msg.widget.mode !== "guest" && (
                        <Link href="/account" className="underline text-primary inline-block pt-1">
                          View in /account →
                        </Link>
                      )}
                    </div>
                  )}

                  {/* Inline JSON */}
                  {msg.widget?.type === "json" && (
                    <pre className="mt-2 rounded bg-background/90 border p-2 text-[11px] overflow-x-auto text-foreground max-h-56">
                      {JSON.stringify(msg.widget.data, null, 2)}
                    </pre>
                  )}
                </div>
                <span className="text-[10px] text-muted-foreground mt-1 px-1">{msg.timestamp}</span>
              </div>
            ))}
            {busy && (
              <div className="text-xs text-muted-foreground animate-pulse px-2">
                Assistant is calling Maison UCP…
              </div>
            )}
            <div ref={chatEndRef} />
          </CardContent>

          {/* Pre-Baked Prompt Chips + Input */}
          <div className="border-t p-3 space-y-3 bg-muted/20">
            <div className="flex flex-wrap gap-1.5">
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs rounded-full"
                disabled={busy !== null}
                onClick={promptBrowse}
              >
                <ShoppingBag className="h-3 w-3 mr-1" /> Browse Maison
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs rounded-full"
                disabled={busy !== null}
                onClick={promptOrders}
              >
                <Package className="h-3 w-3 mr-1" /> Check my orders
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs rounded-full"
                disabled={busy !== null || !selectedProduct}
                onClick={() => promptBuyProduct(selectedProduct, false)}
              >
                Buy {featuredName}
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs rounded-full"
                disabled={busy !== null}
                onClick={() => promptLinkAccount(true)}
              >
                Google Streamlined Link
              </Button>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-xs rounded-full"
                disabled={busy !== null || !selectedProduct}
                onClick={() => promptBuyProduct(selectedProduct, true)}
              >
                Guest Checkout (M2M)
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 text-xs rounded-full"
                disabled={busy !== null}
                onClick={promptDiscovery}
              >
                Probe Discovery
              </Button>
            </div>

            <form onSubmit={handleFreeTextSubmit} className="flex gap-2">
              <Input
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                placeholder="Ask the shopping assistant (e.g. 'Check my orders' or 'Buy a coat')..."
                className="text-sm"
              />
              <Button type="submit" size="icon" disabled={busy !== null || !promptInput.trim()}>
                <Send className="h-4 w-4" />
              </Button>
            </form>
          </div>
        </Card>

        {/* Right Column: Live Token & Protocol Inspector */}
        <div className="lg:col-span-5 space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <KeyRound className="h-4 w-4" /> Active UCP Token
              </CardTitle>
              <CardDescription className="text-xs">
                Decoded JWT held by the simulated agent
              </CardDescription>
            </CardHeader>
            <CardContent>
              {session.connected ? (
                <pre className="text-[11px] bg-muted p-2.5 rounded-md overflow-x-auto max-h-56">
                  {JSON.stringify(session.claims, null, 2)}
                </pre>
              ) : (
                <p className="text-xs text-muted-foreground">
                  No token yet. Click a prompt like <strong>Check my orders</strong> or{" "}
                  <strong>Google Streamlined Link</strong> to authenticate.
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm flex items-center gap-2">
                <Terminal className="h-4 w-4" /> Live Protocol Trace
              </CardTitle>
              <CardDescription className="text-xs">
                Guest email for M2M:{" "}
                <input
                  value={guestEmail}
                  onChange={(e) => setGuestEmail(e.target.value)}
                  className="bg-transparent border-b border-dashed text-foreground px-1 text-xs w-44 focus:outline-none"
                />
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2.5 max-h-[410px] overflow-y-auto">
              {logs.length === 0 ? (
                <p className="text-xs text-muted-foreground">No protocol events yet.</p>
              ) : (
                logs.map((entry) => (
                  <div key={entry.id} className="border rounded-md p-2 space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-[11px]">
                      <span className="font-medium truncate">{entry.title}</span>
                      <Badge
                        variant={entry.status < 400 ? "default" : "destructive"}
                        className="text-[10px] px-1.5 py-0"
                      >
                        {entry.status}
                      </Badge>
                    </div>
                    <pre className="text-[10px] bg-muted p-2 rounded overflow-x-auto max-h-36">
                      {JSON.stringify(entry.payload, null, 2)}
                    </pre>
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
