import type { CreateOrderInput } from "./orders-client"

export interface PendingOrder {
  userSub: string
  orderInput: CreateOrderInput
  total: number
  expiresAt: number
}

// In-memory store — sufficient for a single-instance server.
// For multi-instance deployments, replace with Redis or a shared KV store.
const store = new Map<string, PendingOrder>()

export function storePendingOrder(authReqId: string, data: PendingOrder): void {
  store.set(authReqId, data)
}

export function getPendingOrder(authReqId: string): PendingOrder | undefined {
  const order = store.get(authReqId)
  if (!order) return undefined
  if (order.expiresAt < Date.now()) {
    store.delete(authReqId)
    return undefined
  }
  return order
}

export function clearPendingOrder(authReqId: string): void {
  store.delete(authReqId)
}
