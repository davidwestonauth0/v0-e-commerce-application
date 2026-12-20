"use client"

import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import Script from "next/script"
import { Button } from "@/components/ui/button"
import { Badge } from "@/components/ui/badge"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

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

export function UcpDemoClient({
  googleClientId,
  initialError,
}: {
  googleClientId: string
  initialError?: string
}) {
  const [session, setSession] = useState<TokenSession>({ connected: false })
  const [products, setProducts] = useState<Product[]>([])
  const [selectedProductId, setSelectedProductId] = useState<string>("")
  const [googleAssertion, setGoogleAssertion] = useState<string>("")
  const [guestEmail, setGuestEmail] = useState("guest.shopper@example.com")
  const [busy, setBusy] = useState<string | null>(null)
  const [logs, setLogs] = useState<LogEntry[]>([])
  const googleBtnRef = useRef<HTMLDivElement | null>(null)

  const addLog = (title: string, status: number, payload: unknown) => {
    setLogs((prev) => [
      { id: Date.now() + Math.random(), timestamp: new Date().toLocaleTimeString(), title, status, payload },
      ...prev,
    ])
  }

  const refreshSession = async () => {
    const res = await fetch("/api/ucp-demo/token", { cache: "no-store" })
    if (res.ok) setSession((await res.json()) as TokenSession)
  }

  useEffect(() => {
    refreshSession()
    fetch("/api/products?limit=6")
      .then((r) => r.json())
      .then((json: { data?: Product[] }) => {
        const list = json.data ?? []
        setProducts(list)
        if (list[0]) setSelectedProductId(list[0].id)
      })
      .catch(() => {})
    if (initialError) {
      addLog("OAuth Callback Error", 400, { error: initialError })
    }
  }, [initialError])

  const initGoogleSignIn = () => {
    if (!googleClientId || !googleBtnRef.current || !window.google?.accounts?.id) return
    window.google.accounts.id.initialize({
      client_id: googleClientId,
      callback: ({ credential }) => {
        setGoogleAssertion(credential)
        addLog("Google ID Token Received (Ready for Streamlined Linking)", 200, {
          preview: `${credential.slice(0, 24)}…`,
        })
      },
    })
    window.google.accounts.id.renderButton(googleBtnRef.current, {
      theme: "outline",
      size: "large",
      text: "signin_with",
      width: 280,
    })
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
      if (data.session) setSession(data.session)
    } finally {
      setBusy(null)
    }
  }

  const runGuestM2M = async () => {
    setBusy("guest")
    try {
      const res = await fetch("/api/ucp-demo/token", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mode: "guest" }),
      })
      const data = await res.json()
      addLog("Guest M2M Token (client_credentials)", res.status, data)
      if (data.session) setSession(data.session)
    } finally {
      setBusy(null)
    }
  }

  const resetToken = async () => {
    await fetch("/api/ucp-demo/token", { method: "DELETE" })
    setSession({ connected: false })
    addLog("Reset Agent Token", 200, { connected: false })
  }

  const runDiscovery = async () => {
    setBusy("discovery")
    try {
      const res = await fetch("/api/ucp-demo/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "discovery" }),
      })
      addLog("RFC 9728 Discovery + 401 Challenge", res.status, await res.json())
    } finally {
      setBusy(null)
    }
  }

  const runOrders = async () => {
    setBusy("orders")
    try {
      const res = await fetch("/api/ucp-demo/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "orders" }),
      })
      addLog("GET /api/ucp/orders", res.status, await res.json())
    } finally {
      setBusy(null)
    }
  }

  const runCheckout = async () => {
    const product = products.find((p) => p.id === selectedProductId)
    if (!product) return
    setBusy("checkout")
    try {
      const res = await fetch("/api/ucp-demo/action", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "checkout",
          payload: {
            email: session.mode === "guest" ? guestEmail : undefined,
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
      addLog("POST /api/ucp/checkout", res.status, await res.json())
    } finally {
      setBusy(null)
    }
  }

  return (
    <div className="container mx-auto px-4 py-8 max-w-5xl space-y-6">
      {googleClientId && (
        <Script
          src="https://accounts.google.com/gsi/client"
          strategy="afterInteractive"
          onLoad={initGoogleSignIn}
        />
      )}

      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold">Auth for UCP — Simulated AI Shopping Agent</h1>
          <p className="text-sm text-muted-foreground mt-1">
            Live test harness for Standard Account Linking, Google Streamlined Linking (jwt-bearer),
            Guest M2M Checkout, and OBO + DPoP into Maison&apos;s Orders API.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="outline" size="sm" asChild>
            <Link href="/account">View /account Orders</Link>
          </Button>
          {session.connected && (
            <Button variant="ghost" size="sm" onClick={resetToken}>
              Reset Agent Token
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-3">
        {/* Mode 1: Standard Account Linking */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">1. Standard Account Linking</CardTitle>
            <CardDescription>
              Auth Code + PKCE with <code>dev.ucp.*</code> scopes and no <code>audience</code> param.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild className="w-full">
              <a href="/api/ucp-demo/authorize">Link Maison Account (OAuth)</a>
            </Button>
          </CardContent>
        </Card>

        {/* Mode 2: Google Streamlined Linking */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">2. Google Streamlined Linking</CardTitle>
            <CardDescription>
              Exchanges a real Google ID token via <code>jwt-bearer</code> — zero Auth0 redirect.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {googleClientId ? (
              <div ref={googleBtnRef} />
            ) : (
              <p className="text-xs text-muted-foreground">
                Set <code>NEXT_PUBLIC_UCP_DEMO_GOOGLE_CLIENT_ID</code> to show Sign in with Google,
                or paste a Google ID token below.
              </p>
            )}
            <Input
              placeholder="Or paste Google ID token (JWT)..."
              value={googleAssertion}
              onChange={(e) => setGoogleAssertion(e.target.value)}
              className="text-xs font-mono"
            />
            <div className="grid grid-cols-3 gap-2">
              <Button
                size="sm"
                variant="outline"
                disabled={!googleAssertion || busy !== null}
                onClick={() => runStreamlined("check")}
              >
                check
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!googleAssertion || busy !== null}
                onClick={() => runStreamlined("get")}
              >
                get
              </Button>
              <Button
                size="sm"
                disabled={!googleAssertion || busy !== null}
                onClick={() => runStreamlined("create")}
              >
                create
              </Button>
            </div>
          </CardContent>
        </Card>

        {/* Mode 3: Guest M2M */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">3. Guest Checkout (M2M)</CardTitle>
            <CardDescription>
              <code>client_credentials</code> grant for anonymous agent checkout.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <div>
              <Label htmlFor="guest-email" className="text-xs">
                Guest Email
              </Label>
              <Input
                id="guest-email"
                value={guestEmail}
                onChange={(e) => setGuestEmail(e.target.value)}
                className="mt-1 text-sm"
              />
            </div>
            <Button
              variant="secondary"
              className="w-full"
              disabled={busy !== null}
              onClick={runGuestM2M}
            >
              Get Guest M2M Token
            </Button>
          </CardContent>
        </Card>
      </div>

      {/* Active Token Inspector */}
      <Card>
        <CardHeader className="flex flex-row items-center justify-between">
          <div>
            <CardTitle className="text-base">Active UCP Access Token</CardTitle>
            <CardDescription>Decoded claims from the token currently held by the simulated agent.</CardDescription>
          </div>
          <Badge variant={session.connected ? "default" : "secondary"}>
            {session.connected ? `Connected (${session.mode})` : "Not Connected"}
          </Badge>
        </CardHeader>
        {session.connected && (
          <CardContent>
            <pre className="text-xs bg-muted p-3 rounded-md overflow-x-auto">
              {JSON.stringify(session.claims, null, 2)}
            </pre>
          </CardContent>
        )}
      </Card>

      {/* Live UCP API Actions */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Live UCP Endpoint Actions</CardTitle>
          <CardDescription>
            Calls your live <code>/api/ucp/*</code> endpoints (which exchange shopper tokens via OBO + DPoP into <code>/api/orders</code>).
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="min-w-[220px] flex-1">
              <Label htmlFor="product-select" className="text-xs">
                Product for Checkout
              </Label>
              <select
                id="product-select"
                value={selectedProductId}
                onChange={(e) => setSelectedProductId(e.target.value)}
                className="mt-1 w-full h-9 rounded-md border border-input bg-background px-3 text-sm"
              >
                {products.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} (£{Number(p.price).toFixed(2)})
                  </option>
                ))}
              </select>
            </div>
            <Button variant="outline" disabled={busy !== null} onClick={runDiscovery}>
              Probe RFC 9728 Discovery
            </Button>
            <Button
              variant="outline"
              disabled={!session.connected || busy !== null}
              onClick={runOrders}
            >
              GET /api/ucp/orders
            </Button>
            <Button
              disabled={!session.connected || !selectedProductId || busy !== null}
              onClick={runCheckout}
            >
              POST /api/ucp/checkout
            </Button>
          </div>
        </CardContent>
      </Card>

      {/* Request / Response Log */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Live Protocol Log</CardTitle>
        </CardHeader>
        <CardContent className="space-y-3">
          {logs.length === 0 ? (
            <p className="text-sm text-muted-foreground">No requests yet. Choose a flow above to begin.</p>
          ) : (
            logs.map((entry) => (
              <div key={entry.id} className="border rounded-md p-3 space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold">{entry.title}</span>
                  <div className="flex items-center gap-2">
                    <Badge variant={entry.status < 400 ? "default" : "destructive"}>
                      HTTP {entry.status}
                    </Badge>
                    <span className="text-muted-foreground">{entry.timestamp}</span>
                  </div>
                </div>
                <pre className="text-xs bg-muted p-2 rounded overflow-x-auto">
                  {JSON.stringify(entry.payload, null, 2)}
                </pre>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  )
}
