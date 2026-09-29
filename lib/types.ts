export interface Product {
  id: string
  name: string
  description: string | null
  category: string
  subcategory: string | null
  price: number
  compare_at_price: number | null
  currency: string
  sku: string
  stock_quantity: number
  images: string[]
  sizes: string[]
  colors: string[]
  tags: string[]
  is_active: boolean
  created_at: string
  updated_at: string
}

export interface Customer {
  id: string
  auth0_user_id: string | null
  email: string | null
  first_name: string | null
  last_name: string | null
  phone: string | null
  is_guest: boolean
  guest_session_id: string | null
  created_at: string
  updated_at: string
}

export interface Address {
  id: string
  customer_id: string
  type: string
  first_name: string
  last_name: string
  address_line1: string
  address_line2: string | null
  city: string
  state: string
  postal_code: string
  country: string
  is_default: boolean
  created_at: string
}

export interface Order {
  id: string
  order_number: string
  customer_id: string | null
  status: string
  subtotal: number
  tax: number
  shipping_cost: number
  total: number
  currency: string
  shipping_address_id: string | null
  billing_address_id: string | null
  shipping_method: string | null
  payment_status: string
  payment_intent_id: string | null
  notes: string | null
  estimated_delivery_date: string | null
  collection_date: string | null
  created_at: string
  updated_at: string
}

export interface OrderItem {
  id: string
  order_id: string
  product_id: string
  product_name: string
  product_sku: string
  quantity: number
  size: string | null
  color: string | null
  unit_price: number
  total_price: number
  created_at: string
}

export interface Cart {
  id: string
  customer_id: string | null
  session_id: string | null
  items: CartItem[]
  created_at: string
  updated_at: string
}

export interface CartItem {
  product_id: string
  product_name: string
  product_sku: string
  product_image: string
  quantity: number
  size: string | null
  color: string | null
  unit_price: number
}

// API response types
export interface ApiResponse<T> {
  data?: T
  error?: string
}
