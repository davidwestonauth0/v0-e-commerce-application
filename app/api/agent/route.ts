import {
  ToolLoopAgent,
  createAgentUIStreamResponse,
  tool,
  stepCountIs,
} from "ai"
import { z } from "zod"
import {
  queryProducts,
  checkStock,
  createOrder,
  getOrderStatus,
  getCustomerOrders,
} from "@/lib/mcp/tools"

// Define the shopping agent with MCP-like tools
const shoppingAgent = new ToolLoopAgent({
  model: "openai/gpt-4o",
  instructions: `You are MAISON's AI Shopping Assistant, helping customers browse and purchase premium fashion items.

You have access to the following capabilities:
- Search and browse products by category, price, or keywords
- Check stock availability for specific items
- Help customers place orders
- Check order status and history

Be helpful, friendly, and fashion-savvy. When showing products, provide clear details about pricing, availability, and options. 
Guide users through the shopping experience and help them find items that match their preferences.

Important guidelines:
- Always confirm important actions like placing orders before executing them
- When showing multiple products, present them in a clear, organized way
- If a product is out of stock, suggest similar alternatives
- Be proactive in helping customers complete their shopping journey`,

  tools: {
    searchProducts: tool({
      description: "Search for products in the fashion catalog. Use this to help customers find items by category, name, or price range.",
      inputSchema: z.object({
        category: z.string().optional().describe("Category: tops, bottoms, dresses, outerwear, accessories"),
        search: z.string().optional().describe("Search term for product name or description"),
        min_price: z.number().optional().describe("Minimum price filter"),
        max_price: z.number().optional().describe("Maximum price filter"),
        in_stock_only: z.boolean().optional().describe("Only show items in stock"),
        limit: z.number().optional().describe("Maximum number of results (default: 5)"),
      }),
      execute: async (args) => {
        const products = await queryProducts({ ...args, limit: args.limit || 5 })
        return {
          count: products.length,
          products: products.map((p) => ({
            id: p.id,
            name: p.name,
            description: p.description,
            price: `$${p.price.toFixed(2)}`,
            category: p.category,
            stock: p.stock_quantity > 0 ? `${p.stock_quantity} in stock` : "Out of stock",
            colors: p.colors,
            sizes: p.sizes,
          })),
        }
      },
    }),

    checkProductStock: tool({
      description: "Check the stock availability for a specific product by ID or SKU",
      inputSchema: z.object({
        product_id: z.string().optional().describe("Product UUID"),
        sku: z.string().optional().describe("Product SKU code"),
      }),
      execute: async (args) => {
        const result = await checkStock(args)
        return {
          name: result.product.name,
          sku: result.product.sku,
          price: `$${result.product.price.toFixed(2)}`,
          in_stock: result.in_stock,
          quantity_available: result.stock_quantity,
          sizes: result.product.sizes,
          colors: result.product.colors,
        }
      },
    }),

    placeOrder: tool({
      description: "Place an order for a customer. Requires customer email, items to order, and shipping address. Only call this after confirming with the customer.",
      inputSchema: z.object({
        customer_email: z.string().describe("Customer's email address"),
        items: z.array(z.object({
          product_id: z.string().describe("Product UUID"),
          quantity: z.number().describe("Quantity to order"),
          size: z.string().optional().describe("Size selection"),
          color: z.string().optional().describe("Color selection"),
        })).describe("Items to order"),
        shipping_address: z.object({
          first_name: z.string(),
          last_name: z.string(),
          address_line1: z.string(),
          address_line2: z.string().optional(),
          city: z.string(),
          state: z.string(),
          postal_code: z.string(),
          country: z.string().optional(),
        }).describe("Shipping address"),
      }),
      execute: async (args) => {
        const order = await createOrder(args)
        return {
          success: true,
          order_number: order.order_number,
          status: order.status,
          subtotal: `$${Number(order.subtotal).toFixed(2)}`,
          tax: `$${Number(order.tax).toFixed(2)}`,
          shipping: `$${Number(order.shipping_cost).toFixed(2)}`,
          total: `$${Number(order.total).toFixed(2)}`,
          message: `Order ${order.order_number} has been placed successfully!`,
        }
      },
    }),

    checkOrderStatus: tool({
      description: "Check the status of an existing order by order number",
      inputSchema: z.object({
        order_number: z.string().describe("Order number (e.g., ORD-ABC123-XYZ)"),
      }),
      execute: async (args) => {
        const { order, items } = await getOrderStatus(args)
        return {
          order_number: order.order_number,
          status: order.status,
          payment_status: order.payment_status,
          total: `$${Number(order.total).toFixed(2)}`,
          created_at: new Date(order.created_at).toLocaleDateString(),
          items: items.map((i) => ({
            name: i.product_name,
            quantity: i.quantity,
            size: i.size,
            color: i.color,
            price: `$${Number(i.total_price).toFixed(2)}`,
          })),
        }
      },
    }),

    getOrderHistory: tool({
      description: "Get all orders for a customer by their email address",
      inputSchema: z.object({
        customer_email: z.string().describe("Customer's email address"),
        limit: z.number().optional().describe("Maximum orders to return"),
      }),
      execute: async (args) => {
        const orders = await getCustomerOrders(args)
        return {
          count: orders.length,
          orders: orders.map(({ order }) => ({
            order_number: order.order_number,
            status: order.status,
            total: `$${Number(order.total).toFixed(2)}`,
            date: new Date(order.created_at).toLocaleDateString(),
          })),
        }
      },
    }),
  },

  stopWhen: stepCountIs(15),
})

export async function POST(req: Request) {
  const { messages } = await req.json()

  return createAgentUIStreamResponse({
    agent: shoppingAgent,
    uiMessages: messages,
  })
}
