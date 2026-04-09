import { createClient } from "@/lib/supabase/server"
import type { Product, Order, OrderItem } from "@/lib/types"

// Tool definitions for the MCP server
export const toolDefinitions = [
  {
    name: "query_products",
    description: "Search and query products in the fashion store catalog. Can filter by category, search term, price range, and stock availability.",
    inputSchema: {
      type: "object" as const,
      properties: {
        category: {
          type: "string",
          description: "Product category to filter by (tops, bottoms, dresses, outerwear, accessories)",
        },
        search: {
          type: "string",
          description: "Search term to find products by name, description, or tags",
        },
        min_price: {
          type: "number",
          description: "Minimum price filter",
        },
        max_price: {
          type: "number",
          description: "Maximum price filter",
        },
        in_stock_only: {
          type: "boolean",
          description: "Only return products that are in stock",
        },
        limit: {
          type: "number",
          description: "Maximum number of products to return (default: 10)",
        },
      },
    },
  },
  {
    name: "check_stock",
    description: "Check the stock availability of a specific product by product ID or SKU. Returns current stock quantity and availability status.",
    inputSchema: {
      type: "object" as const,
      properties: {
        product_id: {
          type: "string",
          description: "The UUID of the product to check",
        },
        sku: {
          type: "string",
          description: "The SKU of the product to check (alternative to product_id)",
        },
      },
    },
  },
  {
    name: "create_order",
    description: "Create a new order for a customer. Requires authentication with orders:write scope. Creates an order with the specified items and shipping address.",
    inputSchema: {
      type: "object" as const,
      properties: {
        customer_email: {
          type: "string",
          description: "Email address of the customer",
        },
        items: {
          type: "array",
          description: "Array of items to order",
          items: {
            type: "object",
            properties: {
              product_id: { type: "string", description: "Product UUID" },
              quantity: { type: "number", description: "Quantity to order" },
              size: { type: "string", description: "Size selection (if applicable)" },
              color: { type: "string", description: "Color selection (if applicable)" },
            },
            required: ["product_id", "quantity"],
          },
        },
        shipping_address: {
          type: "object",
          description: "Shipping address for the order",
          properties: {
            first_name: { type: "string" },
            last_name: { type: "string" },
            address_line1: { type: "string" },
            address_line2: { type: "string" },
            city: { type: "string" },
            state: { type: "string" },
            postal_code: { type: "string" },
            country: { type: "string" },
          },
          required: ["first_name", "last_name", "address_line1", "city", "state", "postal_code"],
        },
      },
      required: ["customer_email", "items", "shipping_address"],
    },
  },
  {
    name: "get_order_status",
    description: "Get the status and details of an existing order by order number. Returns order status, items, and shipping information.",
    inputSchema: {
      type: "object" as const,
      properties: {
        order_number: {
          type: "string",
          description: "The order number (e.g., ORD-ABC123-XYZ)",
        },
      },
      required: ["order_number"],
    },
  },
  {
    name: "get_customer_orders",
    description: "Get all orders for a specific customer by email. Requires authentication with orders:read scope.",
    inputSchema: {
      type: "object" as const,
      properties: {
        customer_email: {
          type: "string",
          description: "Email address of the customer",
        },
        limit: {
          type: "number",
          description: "Maximum number of orders to return (default: 10)",
        },
      },
      required: ["customer_email"],
    },
  },
]

// Tool execution functions
export async function queryProducts(args: {
  category?: string
  search?: string
  min_price?: number
  max_price?: number
  in_stock_only?: boolean
  limit?: number
}): Promise<Product[]> {
  const supabase = await createClient()
  const limit = args.limit || 10

  let query = supabase
    .from("products")
    .select("*")
    .eq("is_active", true)
    .order("created_at", { ascending: false })
    .limit(limit)

  if (args.category) {
    query = query.eq("category", args.category)
  }

  if (args.search) {
    query = query.or(`name.ilike.%${args.search}%,description.ilike.%${args.search}%`)
  }

  if (args.min_price !== undefined) {
    query = query.gte("price", args.min_price)
  }

  if (args.max_price !== undefined) {
    query = query.lte("price", args.max_price)
  }

  if (args.in_stock_only) {
    query = query.gt("stock_quantity", 0)
  }

  const { data, error } = await query

  if (error) throw new Error(error.message)
  return data || []
}

export async function checkStock(args: {
  product_id?: string
  sku?: string
}): Promise<{ product: Product; in_stock: boolean; stock_quantity: number }> {
  if (!args.product_id && !args.sku) {
    throw new Error("Either product_id or sku must be provided")
  }

  const supabase = await createClient()

  let query = supabase.from("products").select("*")

  if (args.product_id) {
    query = query.eq("id", args.product_id)
  } else if (args.sku) {
    query = query.eq("sku", args.sku)
  }

  const { data, error } = await query.single()

  if (error) throw new Error(`Product not found: ${error.message}`)

  return {
    product: data,
    in_stock: data.stock_quantity > 0,
    stock_quantity: data.stock_quantity,
  }
}

function generateOrderNumber(): string {
  const timestamp = Date.now().toString(36).toUpperCase()
  const random = Math.random().toString(36).substring(2, 6).toUpperCase()
  return `ORD-${timestamp}-${random}`
}

export async function createOrder(args: {
  customer_email: string
  items: Array<{
    product_id: string
    quantity: number
    size?: string
    color?: string
  }>
  shipping_address: {
    first_name: string
    last_name: string
    address_line1: string
    address_line2?: string
    city: string
    state: string
    postal_code: string
    country?: string
  }
}): Promise<Order> {
  const supabase = await createClient()

  // Get product details for all items
  const productIds = args.items.map((i) => i.product_id)
  const { data: products, error: productsError } = await supabase
    .from("products")
    .select("*")
    .in("id", productIds)

  if (productsError) throw new Error(productsError.message)
  if (!products || products.length === 0) throw new Error("No valid products found")

  const productMap = new Map(products.map((p) => [p.id, p]))

  // Validate stock
  for (const item of args.items) {
    const product = productMap.get(item.product_id)
    if (!product) throw new Error(`Product ${item.product_id} not found`)
    if (product.stock_quantity < item.quantity) {
      throw new Error(`Insufficient stock for ${product.name}. Available: ${product.stock_quantity}`)
    }
  }

  // Find or create customer
  let customerId: string

  const { data: existingCustomer } = await supabase
    .from("customers")
    .select("id")
    .eq("email", args.customer_email)
    .single()

  if (existingCustomer) {
    customerId = existingCustomer.id
  } else {
    const { data: newCustomer, error: customerError } = await supabase
      .from("customers")
      .insert({
        email: args.customer_email,
        first_name: args.shipping_address.first_name,
        last_name: args.shipping_address.last_name,
        is_guest: true,
      })
      .select("id")
      .single()

    if (customerError) throw new Error(customerError.message)
    customerId = newCustomer.id
  }

  // Create address
  const { data: address, error: addressError } = await supabase
    .from("addresses")
    .insert({
      customer_id: customerId,
      type: "shipping",
      first_name: args.shipping_address.first_name,
      last_name: args.shipping_address.last_name,
      address_line1: args.shipping_address.address_line1,
      address_line2: args.shipping_address.address_line2 || null,
      city: args.shipping_address.city,
      state: args.shipping_address.state,
      postal_code: args.shipping_address.postal_code,
      country: args.shipping_address.country || "US",
    })
    .select("id")
    .single()

  if (addressError) throw new Error(addressError.message)

  // Calculate totals
  let subtotal = 0
  const orderItems: Array<{
    product_id: string
    product_name: string
    product_sku: string
    quantity: number
    size: string | null
    color: string | null
    unit_price: number
    total_price: number
  }> = []

  for (const item of args.items) {
    const product = productMap.get(item.product_id)!
    const itemTotal = product.price * item.quantity
    subtotal += itemTotal

    orderItems.push({
      product_id: item.product_id,
      product_name: product.name,
      product_sku: product.sku,
      quantity: item.quantity,
      size: item.size || null,
      color: item.color || null,
      unit_price: product.price,
      total_price: itemTotal,
    })
  }

  const tax = subtotal * 0.08
  const shippingCost = subtotal >= 100 ? 0 : 9.99
  const total = subtotal + tax + shippingCost

  // Create order
  const { data: order, error: orderError } = await supabase
    .from("orders")
    .insert({
      order_number: generateOrderNumber(),
      customer_id: customerId,
      status: "confirmed",
      subtotal,
      tax,
      shipping_cost: shippingCost,
      total,
      shipping_address_id: address.id,
      billing_address_id: address.id,
      shipping_method: "standard",
      payment_status: "paid",
    })
    .select("*")
    .single()

  if (orderError) throw new Error(orderError.message)

  // Create order items
  const { error: itemsError } = await supabase
    .from("order_items")
    .insert(orderItems.map((item) => ({ ...item, order_id: order.id })))

  if (itemsError) throw new Error(itemsError.message)

  // Update stock (decrement)
  for (const item of args.items) {
    const product = productMap.get(item.product_id)!
    await supabase
      .from("products")
      .update({ stock_quantity: product.stock_quantity - item.quantity })
      .eq("id", item.product_id)
  }

  return order
}

export async function getOrderStatus(args: {
  order_number: string
}): Promise<{ order: Order; items: OrderItem[] }> {
  const supabase = await createClient()

  const { data: order, error: orderError } = await supabase
    .from("orders")
    .select("*")
    .eq("order_number", args.order_number)
    .single()

  if (orderError) throw new Error(`Order not found: ${orderError.message}`)

  const { data: items, error: itemsError } = await supabase
    .from("order_items")
    .select("*")
    .eq("order_id", order.id)

  if (itemsError) throw new Error(itemsError.message)

  return { order, items: items || [] }
}

export async function getCustomerOrders(args: {
  customer_email: string
  limit?: number
}): Promise<Array<{ order: Order; items: OrderItem[] }>> {
  const supabase = await createClient()
  const limit = args.limit || 10

  // Find customer
  const { data: customer, error: customerError } = await supabase
    .from("customers")
    .select("id")
    .eq("email", args.customer_email)
    .single()

  if (customerError || !customer) {
    return []
  }

  // Get orders
  const { data: orders, error: ordersError } = await supabase
    .from("orders")
    .select("*")
    .eq("customer_id", customer.id)
    .order("created_at", { ascending: false })
    .limit(limit)

  if (ordersError) throw new Error(ordersError.message)

  // Get items for all orders
  const result: Array<{ order: Order; items: OrderItem[] }> = []

  for (const order of orders || []) {
    const { data: items } = await supabase
      .from("order_items")
      .select("*")
      .eq("order_id", order.id)

    result.push({ order, items: items || [] })
  }

  return result
}
