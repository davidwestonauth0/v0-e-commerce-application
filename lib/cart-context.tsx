"use client"

import { createContext, useContext, useEffect, useState, useCallback, type ReactNode } from "react"
import type { CartItem } from "./types"
import { syncMergedMetadata } from "./anon-session-client"

interface CartContextType {
  items: CartItem[]
  isLoaded: boolean
  addItem: (item: CartItem) => void
  removeItem: (productId: string, size?: string | null, color?: string | null) => void
  updateQuantity: (productId: string, quantity: number, size?: string | null, color?: string | null) => void
  clearCart: () => void
  itemCount: number
  subtotal: number
}

const CartContext = createContext<CartContextType | null>(null)

const CART_STORAGE_KEY = "fashion-store-cart"
const CART_ID_STORAGE_KEY = "fashion-store-cart-id"

function getOrCreateCartId(): string {
  let id = window.localStorage.getItem(CART_ID_STORAGE_KEY)
  if (!id) {
    id = crypto.randomUUID()
    window.localStorage.setItem(CART_ID_STORAGE_KEY, id)
  }
  return id
}

export function CartProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<CartItem[]>([])
  const [isLoaded, setIsLoaded] = useState(false)

  // Load cart from localStorage on mount
  useEffect(() => {
    const stored = localStorage.getItem(CART_STORAGE_KEY)
    if (stored) {
      try {
        setItems(JSON.parse(stored))
      } catch {
        // Invalid JSON, ignore
      }
    }
    setIsLoaded(true)
  }, [])

  // Save cart to localStorage on changes
  useEffect(() => {
    if (isLoaded) {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items))
    }
  }, [items, isLoaded])

  useEffect(() => {
    if (!isLoaded) return
    if (items.length === 0) return
    const timeout = setTimeout(() => {
      syncMergedMetadata({ cart_id: getOrCreateCartId() })
    }, 2000)
    return () => clearTimeout(timeout)
  }, [items, isLoaded])

  const addItem = useCallback((item: CartItem) => {
    setItems((prev) => {
      const existingIndex = prev.findIndex(
        (i) => i.product_id === item.product_id && i.size === item.size && i.color === item.color
      )
      if (existingIndex >= 0) {
        const updated = [...prev]
        updated[existingIndex] = {
          ...updated[existingIndex],
          quantity: updated[existingIndex].quantity + item.quantity,
        }
        return updated
      }
      return [...prev, item]
    })
  }, [])

  const removeItem = useCallback((productId: string, size?: string | null, color?: string | null) => {
    setItems((prev) =>
      prev.filter(
        (i) => !(i.product_id === productId && i.size === size && i.color === color)
      )
    )
  }, [])

  const updateQuantity = useCallback(
    (productId: string, quantity: number, size?: string | null, color?: string | null) => {
      if (quantity <= 0) {
        removeItem(productId, size, color)
        return
      }
      setItems((prev) =>
        prev.map((i) =>
          i.product_id === productId && i.size === size && i.color === color
            ? { ...i, quantity }
            : i
        )
      )
    },
    [removeItem]
  )

  const clearCart = useCallback(() => {
    setItems([])
  }, [])

  const itemCount = items.reduce((sum, item) => sum + item.quantity, 0)
  const subtotal = items.reduce((sum, item) => sum + item.unit_price * item.quantity, 0)

  return (
    <CartContext.Provider
      value={{ items, isLoaded, addItem, removeItem, updateQuantity, clearCart, itemCount, subtotal }}
    >
      {children}
    </CartContext.Provider>
  )
}

export function useCart() {
  const context = useContext(CartContext)
  if (!context) {
    throw new Error("useCart must be used within a CartProvider")
  }
  return context
}
