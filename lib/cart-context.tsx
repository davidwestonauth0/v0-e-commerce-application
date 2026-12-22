"use client"

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useCallback,
  type ReactNode,
} from "react"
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
const CART_COOKIE_NAME = "maison_cart"

function getOrCreateCartId(): string {
  let id = window.localStorage.getItem(CART_ID_STORAGE_KEY)
  if (!id) {
    id = crypto.randomUUID()
    window.localStorage.setItem(CART_ID_STORAGE_KEY, id)
  }
  return id
}

function writeCartCookie(items: CartItem[]): void {
  if (typeof document === "undefined") return
  if (items.length === 0) {
    document.cookie = `${CART_COOKIE_NAME}=; path=/; max-age=0; SameSite=Lax`
    return
  }
  const encoded = encodeURIComponent(JSON.stringify(items))
  if (encoded.length <= 3800) {
    document.cookie = `${CART_COOKIE_NAME}=${encoded}; path=/; max-age=604800; SameSite=Lax`
  }
}

export function CartProvider({
  children,
  initialItems = [],
}: {
  children: ReactNode
  initialItems?: CartItem[]
}) {
  const [items, setItems] = useState<CartItem[]>(initialItems)
  const [isLoaded, setIsLoaded] = useState<boolean>(initialItems.length > 0)
  const hasHydratedRef = useRef(false)

  // Hydrate from localStorage if the SSR cookie was empty, then enable persistence
  useEffect(() => {
    if (initialItems.length > 0) {
      localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(initialItems))
    } else {
      const stored = localStorage.getItem(CART_STORAGE_KEY)
      if (stored) {
        try {
          const parsed = JSON.parse(stored) as CartItem[]
          if (Array.isArray(parsed) && parsed.length > 0) {
            setItems(parsed)
            writeCartCookie(parsed)
          }
        } catch {
          // Invalid JSON, ignore
        }
      }
    }
    hasHydratedRef.current = true
    setIsLoaded(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Persist cart to both localStorage and the SSR cookie on changes
  useEffect(() => {
    if (!hasHydratedRef.current) return
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(items))
    writeCartCookie(items)
  }, [items])

  useEffect(() => {
    if (!isLoaded) return
    if (items.length === 0) return
    if (typeof window !== "undefined" && window.location.pathname.startsWith("/checkout")) {
      return
    }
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
