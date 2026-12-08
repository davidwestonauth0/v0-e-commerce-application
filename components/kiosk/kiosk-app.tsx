"use client"

import { useRef, useState } from "react"
import { QRCodeSVG } from "qrcode.react"
import { CheckCircle2, PackageCheck, PackageOpen, RotateCcw, Undo2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Spinner } from "@/components/ui/spinner"

// A mock in-store touchscreen kiosk for returning items or collecting an
// in-store order. Deliberately built for a device with NO keyboard and NO
// trust of its own — it never asks for a password or a typed code. Instead
// it authenticates via the OAuth Device Authorization Grant (RFC 8628):
// show a QR code, let the customer's own phone confirm it, then poll until
// that confirmation lands. See README.md's "Returning an item at an
// in-store kiosk" section for the full walkthrough, and
// lib/kiosk-device-flow.ts for the server-side half of this exchange —
// that half, and the /api/kiosk/device/* routes, are fully mode-agnostic;
// only this file's UI/filtering differs between the two journeys.
//
// Every screen here always has an explicit way back to `idle` (or gets
// there automatically) — a kiosk has no browser back button a customer
// would reach for, and always needs to be ready for the NEXT customer.

type Mode = "return" | "collect"

interface OrderItemView {
  id: string
  product_name: string
  quantity: number
  size: string | null
  color: string | null
}

interface OrderView {
  id: string
  order_number: string
  status: string
  shipping_method: string | null
  collection_date: string | null
  created_at: string
  order_items: OrderItemView[]
}

type Screen =
  | { name: "idle" }
  | { name: "starting"; mode: Mode }
  | {
      name: "awaiting-scan"
      mode: Mode
      verificationUriComplete: string
      userCode: string
      deviceCode: string
      intervalMs: number
    }
  | { name: "loading-orders"; mode: Mode }
  | { name: "orders"; mode: Mode; orders: OrderView[] }
  | { name: "confirm-return"; orders: OrderView[]; order: OrderView; item: OrderItemView }
  | { name: "confirm-collect"; orders: OrderView[]; order: OrderView }
  | { name: "return-complete" }
  | { name: "collect-complete" }
  | { name: "error"; message: string }

const FLOW_COMPLETE_RESET_MS = 8000
const POLL_TIMEOUT_MS = 5 * 60 * 1000

// The ID token is already sent to this browser as part of the device-flow
// completion (same trust boundary as the access token — see the poll route's
// own comment), so decoding it client-side for a first-name greeting adds no
// new exposure. `profile` is already part of the scope requested in
// lib/kiosk-device-flow.ts, so given_name/name are populated.
function decodeFirstName(idToken: string | undefined): string | null {
  if (!idToken) return null
  try {
    const payloadB64 = idToken.split(".")[1]
    const normalized = payloadB64.replace(/-/g, "+").replace(/_/g, "/")
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4)
    const payload = JSON.parse(atob(padded)) as { given_name?: string; name?: string; nickname?: string }
    return payload.given_name || payload.name || payload.nickname || null
  } catch {
    return null
  }
}

export function KioskApp() {
  const [screen, setScreen] = useState<Screen>({ name: "idle" })
  const [customerName, setCustomerName] = useState<string | null>(null)
  // Held in component state only — never localStorage/sessionStorage. This
  // is a shared device; nothing about one customer's session should
  // survive for the next person to walk up and find.
  const accessTokenRef = useRef<string | null>(null)
  const cancelledRef = useRef(false)
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  function stopPolling() {
    cancelledRef.current = true
    if (pollTimerRef.current) clearTimeout(pollTimerRef.current)
    pollTimerRef.current = null
  }

  function resetToIdle() {
    stopPolling()
    accessTokenRef.current = null
    setCustomerName(null)
    setScreen({ name: "idle" })
  }

  async function startFlow(mode: Mode) {
    setScreen({ name: "starting", mode })
    try {
      const res = await fetch("/api/kiosk/device/start", { method: "POST" })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || "Could not start")
      const data = body.data as {
        device_code: string
        user_code: string
        verification_uri_complete: string
        qr_uri: string
        interval: number
        expires_in: number
      }
      cancelledRef.current = false
      const intervalMs = Math.max(data.interval, 1) * 1000
      setScreen({
        name: "awaiting-scan",
        mode,
        // Storefront Smart Link, not Auth0's verification_uri_complete
        // directly — see lib/kiosk-device-flow.ts's qr_uri comment for why.
        verificationUriComplete: data.qr_uri,
        userCode: data.user_code,
        deviceCode: data.device_code,
        intervalMs,
      })
      pollOnce(mode, data.device_code, intervalMs, Date.now() + POLL_TIMEOUT_MS)
    } catch (err) {
      setScreen({
        name: "error",
        message: err instanceof Error ? err.message : "Could not start",
      })
    }
  }

  async function pollOnce(mode: Mode, deviceCode: string, intervalMs: number, deadline: number) {
    if (cancelledRef.current) return
    try {
      const res = await fetch("/api/kiosk/device/poll", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ device_code: deviceCode }),
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || "Poll failed")
      const result = body.data as
        | { status: "pending" | "slow_down" }
        | { status: "expired" }
        | { status: "denied"; reason: string }
        | { status: "complete"; accessToken: string; idToken?: string }

      if (result.status === "complete") {
        if (cancelledRef.current) return
        accessTokenRef.current = result.accessToken
        setCustomerName(decodeFirstName(result.idToken))
        await loadOrders(mode)
        return
      }
      if (result.status === "expired") {
        setScreen({ name: "error", message: "That code expired — please start again." })
        return
      }
      if (result.status === "denied") {
        setScreen({ name: "error", message: result.reason || "Login was declined." })
        return
      }
      // pending or slow_down — back off a little more generously on
      // slow_down, otherwise keep the server-provided interval.
      const nextDelay = result.status === "slow_down" ? intervalMs + 2000 : intervalMs
      if (Date.now() >= deadline) {
        setScreen({ name: "error", message: "No scan received in time — please start again." })
        return
      }
      pollTimerRef.current = setTimeout(() => pollOnce(mode, deviceCode, nextDelay, deadline), nextDelay)
    } catch (err) {
      if (cancelledRef.current) return
      setScreen({
        name: "error",
        message: err instanceof Error ? err.message : "Something went wrong",
      })
    }
  }

  async function loadOrders(mode: Mode) {
    setScreen({ name: "loading-orders", mode })
    try {
      const token = accessTokenRef.current
      if (!token) throw new Error("Missing access token")
      // No DPoP proof — the device flow never presents one during
      // /oauth/token polling (same as the CIBA-issued tokens
      // lib/api/auth-orders.ts already accepts as plain Bearer).
      const res = await fetch("/api/orders", {
        headers: { Authorization: `Bearer ${token}` },
      })
      const body = await res.json()
      if (!res.ok) throw new Error(body.error || "Could not load orders")
      setScreen({ name: "orders", mode, orders: (body.data ?? []) as OrderView[] })
    } catch (err) {
      setScreen({
        name: "error",
        message: err instanceof Error ? err.message : "Could not load your orders",
      })
    }
  }

  function requestReturn(orders: OrderView[], order: OrderView, item: OrderItemView) {
    setScreen({ name: "confirm-return", orders, order, item })
  }

  function requestCollect(orders: OrderView[], order: OrderView) {
    setScreen({ name: "confirm-collect", orders, order })
  }

  function confirmReturn() {
    // Mocked — no order-status mutation, no return record. This journey
    // ends in a confirmation screen, matching the "mock" scope of this
    // feature (see README.md §11).
    setScreen({ name: "return-complete" })
    setTimeout(resetToIdle, FLOW_COMPLETE_RESET_MS)
  }

  function confirmCollect() {
    // Mocked, same as confirmReturn — no order-status mutation.
    setScreen({ name: "collect-complete" })
    setTimeout(resetToIdle, FLOW_COMPLETE_RESET_MS)
  }

  return (
    <div className="min-h-screen w-full flex items-center justify-center bg-neutral-950 p-6">
      <div className="w-full max-w-md">
        {screen.name === "idle" && (
          <IdleScreen onStartReturn={() => startFlow("return")} onStartCollect={() => startFlow("collect")} />
        )}
        {screen.name === "starting" && <CenteredSpinner label="Starting…" />}
        {screen.name === "awaiting-scan" && (
          <ScanScreen
            url={screen.verificationUriComplete}
            userCode={screen.userCode}
            onCancel={resetToIdle}
          />
        )}
        {screen.name === "loading-orders" && <CenteredSpinner label="Finding your orders…" />}
        {screen.name === "orders" && screen.mode === "return" && (
          <ReturnOrdersScreen
            orders={screen.orders}
            customerName={customerName}
            onSelectItem={requestReturn}
            onCancel={resetToIdle}
          />
        )}
        {screen.name === "orders" && screen.mode === "collect" && (
          <CollectOrdersScreen
            orders={screen.orders}
            customerName={customerName}
            onSelectOrder={requestCollect}
            onCancel={resetToIdle}
          />
        )}
        {screen.name === "confirm-return" && (
          <ConfirmReturnScreen
            item={screen.item}
            onConfirm={confirmReturn}
            onCancel={() => setScreen({ name: "orders", mode: "return", orders: screen.orders })}
          />
        )}
        {screen.name === "confirm-collect" && (
          <ConfirmCollectScreen
            order={screen.order}
            onConfirm={confirmCollect}
            onCancel={() => setScreen({ name: "orders", mode: "collect", orders: screen.orders })}
          />
        )}
        {screen.name === "return-complete" && <ReturnCompleteScreen />}
        {screen.name === "collect-complete" && <CollectCompleteScreen />}
        {screen.name === "error" && <ErrorScreen message={screen.message} onRestart={resetToIdle} />}
      </div>
    </div>
  )
}

function KioskCard({ children }: { children: React.ReactNode }) {
  return (
    <Card className="bg-white">
      <CardContent className="flex flex-col items-center gap-6 py-10 text-center">
        {children}
      </CardContent>
    </Card>
  )
}

function IdleScreen({
  onStartReturn,
  onStartCollect,
}: {
  onStartReturn: () => void
  onStartCollect: () => void
}) {
  return (
    <KioskCard>
      <PackageOpen className="size-16 text-neutral-700" />
      <div>
        <h1 className="text-2xl font-semibold">Maison In-Store</h1>
        <p className="mt-2 text-muted-foreground">
          Returning or collecting something? We&apos;ll pull up your orders in a moment.
        </p>
      </div>
      <div className="flex w-full flex-col gap-3">
        <Button size="lg" className="h-16 w-full text-lg" onClick={onStartCollect}>
          <PackageCheck className="size-5" />
          Collect an order
        </Button>
        <Button size="lg" variant="outline" className="h-16 w-full text-lg" onClick={onStartReturn}>
          <Undo2 className="size-5" />
          Return an item
        </Button>
      </div>
    </KioskCard>
  )
}

function CenteredSpinner({ label }: { label: string }) {
  return (
    <KioskCard>
      <Spinner className="size-8" />
      <p className="text-muted-foreground">{label}</p>
    </KioskCard>
  )
}

function ScanScreen({
  url,
  userCode,
  onCancel,
}: {
  url: string
  userCode: string
  onCancel: () => void
}) {
  return (
    <KioskCard>
      <div>
        <h2 className="text-xl font-semibold">Scan to continue</h2>
        <p className="mt-2 text-muted-foreground">
          Open your phone&apos;s camera and scan this code to sign in.
        </p>
      </div>
      <div className="rounded-lg border bg-white p-4">
        <QRCodeSVG value={url} size={220} />
      </div>
      <div>
        <p className="text-sm text-muted-foreground">Can&apos;t scan? Enter this code instead:</p>
        <p className="mt-1 font-mono text-2xl font-semibold tracking-widest">{userCode}</p>
      </div>
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Spinner className="size-4" />
        Waiting for your phone…
      </div>
      <Button size="lg" variant="ghost" onClick={onCancel}>
        Cancel
      </Button>
    </KioskCard>
  )
}

function ReturnOrdersScreen({
  orders,
  customerName,
  onSelectItem,
  onCancel,
}: {
  orders: OrderView[]
  customerName: string | null
  onSelectItem: (orders: OrderView[], order: OrderView, item: OrderItemView) => void
  onCancel: () => void
}) {
  const items = orders.flatMap((order) => order.order_items.map((item) => ({ order, item })))

  return (
    <div className="space-y-4">
      <KioskCard>
        <h2 className="text-xl font-semibold">
          {customerName ? `Hi ${customerName}, select an item to return` : "Select an item to return"}
        </h2>
      </KioskCard>
      {items.length === 0 ? (
        <KioskCard>
          <p className="text-muted-foreground">No eligible orders were found on your account.</p>
        </KioskCard>
      ) : (
        <div className="space-y-3">
          {items.map(({ order, item }) => (
            <Card key={item.id} className="bg-white">
              <CardContent className="flex items-center justify-between gap-4 py-4">
                <div className="text-left">
                  <p className="font-medium">{item.product_name}</p>
                  <p className="text-sm text-muted-foreground">
                    Order #{order.order_number}
                    {item.size ? ` · ${item.size}` : ""}
                    {item.color ? ` · ${item.color}` : ""}
                  </p>
                </div>
                <Button size="lg" variant="outline" onClick={() => onSelectItem(orders, order, item)}>
                  Return
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      {/* variant="ghost" has no default text color of its own (only a hover
          color) — on this screen's dark page background that left it
          effectively invisible until hovered. "secondary" gives it a real
          background/text color at rest while still reading as the lower-
          emphasis action next to "Return" above. */}
      <Button size="lg" variant="secondary" className="w-full" onClick={onCancel}>
        Done
      </Button>
    </div>
  )
}

function CollectOrdersScreen({
  orders,
  customerName,
  onSelectOrder,
  onCancel,
}: {
  orders: OrderView[]
  customerName: string | null
  onSelectOrder: (orders: OrderView[], order: OrderView) => void
  onCancel: () => void
}) {
  // Collection is a whole-order action, unlike returns (per line item) —
  // one row per eligible order, filtered to orders actually placed for
  // in-store collection.
  const collectableOrders = orders.filter((order) => order.shipping_method === "collect_in_store")

  return (
    <div className="space-y-4">
      <KioskCard>
        <h2 className="text-xl font-semibold">
          {customerName ? `Hi ${customerName}, select an order to collect` : "Select an order to collect"}
        </h2>
      </KioskCard>
      {collectableOrders.length === 0 ? (
        <KioskCard>
          <p className="text-muted-foreground">
            No orders on your account are set for in-store collection.
          </p>
        </KioskCard>
      ) : (
        <div className="space-y-3">
          {collectableOrders.map((order) => (
            <Card key={order.id} className="bg-white">
              <CardContent className="flex items-center justify-between gap-4 py-4">
                <div className="text-left">
                  <p className="font-medium">Order #{order.order_number}</p>
                  <p className="text-sm text-muted-foreground">
                    {order.order_items.length} item{order.order_items.length === 1 ? "" : "s"}
                    {order.collection_date ? ` · Ready ${order.collection_date}` : ""}
                  </p>
                </div>
                <Button size="lg" variant="outline" onClick={() => onSelectOrder(orders, order)}>
                  Collect
                </Button>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
      <Button size="lg" variant="secondary" className="w-full" onClick={onCancel}>
        Done
      </Button>
    </div>
  )
}

function ConfirmReturnScreen({
  item,
  onConfirm,
  onCancel,
}: {
  item: OrderItemView
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <KioskCard>
      <h2 className="text-xl font-semibold">Confirm return</h2>
      <p className="text-muted-foreground">
        Return <span className="font-medium text-foreground">{item.product_name}</span>?
      </p>
      <div className="grid w-full grid-cols-2 gap-3">
        <Button size="lg" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="lg" onClick={onConfirm}>
          Yes, return it
        </Button>
      </div>
    </KioskCard>
  )
}

function ConfirmCollectScreen({
  order,
  onConfirm,
  onCancel,
}: {
  order: OrderView
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <KioskCard>
      <h2 className="text-xl font-semibold">Confirm collection</h2>
      <p className="text-muted-foreground">
        Collect order <span className="font-medium text-foreground">#{order.order_number}</span>?
      </p>
      <div className="grid w-full grid-cols-2 gap-3">
        <Button size="lg" variant="outline" onClick={onCancel}>
          Cancel
        </Button>
        <Button size="lg" onClick={onConfirm}>
          Yes, collect it
        </Button>
      </div>
    </KioskCard>
  )
}

function ReturnCompleteScreen() {
  return (
    <KioskCard>
      <CheckCircle2 className="size-16 text-green-600" />
      <div>
        <h2 className="text-xl font-semibold">Return started</h2>
        <p className="mt-2 text-muted-foreground">
          Please place the item in the secure drop box. You&apos;ll get an email once it&apos;s
          been checked in.
        </p>
      </div>
    </KioskCard>
  )
}

function CollectCompleteScreen() {
  return (
    <KioskCard>
      <CheckCircle2 className="size-16 text-green-600" />
      <div>
        <h2 className="text-xl font-semibold">You&apos;re all set</h2>
        <p className="mt-2 text-muted-foreground">
          Please show this confirmation to a member of staff to collect your order.
        </p>
      </div>
    </KioskCard>
  )
}

function ErrorScreen({ message, onRestart }: { message: string; onRestart: () => void }) {
  return (
    <KioskCard>
      <p className="text-destructive">{message}</p>
      <Button size="lg" variant="outline" onClick={onRestart}>
        <RotateCcw className="size-4" />
        Start over
      </Button>
    </KioskCard>
  )
}
