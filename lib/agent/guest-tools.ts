import { tool, type Tool } from "ai"
import { z } from "zod"

import { checkStock, lookupProductsForCart, queryProducts } from "@/lib/mcp/tools"
import { createGuestOrder } from "@/lib/guest-orders"

// Guest-safe equivalents of the MCP query_products/check_stock tools. Guests
// have no Auth0 session, so openMcpSession()/getMcpAccessToken() (which calls
// auth0.getAccessToken() and throws MISSING_SESSION) is never reachable —
// these call the same underlying Supabase-only functions the MCP server
// wraps directly, and shape the output identically so the existing
// ToolOutputDisplay rendering in AgentChat.tsx needs no changes.
export function createGuestProductTools(): Record<string, Tool> {
  return {
    query_products: tool({
      description: "Search and filter products in the fashion catalog.",
      inputSchema: z.object({
        category: z
          .string()
          .optional()
          .describe("Product category (tops, bottoms, dresses, outerwear, accessories)"),
        search: z.string().optional().describe("Search term for product name/description/tags"),
        min_price: z.number().optional().describe("Minimum price filter"),
        max_price: z.number().optional().describe("Maximum price filter"),
        in_stock_only: z.boolean().optional().describe("Only return products with stock > 0"),
        limit: z.number().optional().describe("Max number of products to return (default 10)"),
      }),
      execute: async (args) => {
        const products = await queryProducts(args)
        return {
          count: products.length,
          products: products.map((p) => ({
            id: p.id,
            name: p.name,
            price: p.price,
            category: p.category,
            stock_quantity: p.stock_quantity,
            colors: p.colors,
            sizes: p.sizes,
            image_url: p.images?.[0] ?? null,
          })),
        }
      },
    }),
    check_stock: tool({
      description: "Check stock availability for a product by ID or SKU.",
      inputSchema: z.object({
        product_id: z.string().optional().describe("UUID of the product"),
        sku: z.string().optional().describe("SKU of the product (alternative to product_id)"),
      }),
      execute: async (args) => {
        const result = await checkStock(args)
        return {
          product_name: result.product.name,
          sku: result.product.sku,
          price: result.product.price,
          in_stock: result.in_stock,
          stock_quantity: result.stock_quantity,
          available_sizes: result.product.sizes,
          available_colors: result.product.colors,
        }
      },
    }),
  }
}

const guestShippingAddressSchema = z.object({
  first_name: z.string(),
  last_name: z.string(),
  address_line1: z.string(),
  address_line2: z.string().optional(),
  city: z.string(),
  state: z.string(),
  postal_code: z.string(),
  country: z.string().optional(),
})

// Places an order for an unauthenticated shopper (Supabase-only, no Auth0
// token). guestSessionId is threaded in from the guest_sid cookie read at the
// top of the route handler — createGuestOrder reuses it instead of minting a
// fresh one, so /api/auth/claim-guest-order can find this order later
// regardless of whether it came from web checkout or the agent.
export function createGuestOrderTool(guestSessionId: string): Tool {
  return tool({
    description:
      "Place a new order for a guest shopper who is not signed in. Collect email, name, " +
      "and shipping address conversationally before calling this.",
    inputSchema: z.object({
      email: z.string().email(),
      items: z.array(
        z.object({
          product_id: z.string().describe("Product UUID"),
          quantity: z.number().describe("Quantity to order"),
          size: z.string().optional(),
          color: z.string().optional(),
        }),
      ),
      shipping_address: guestShippingAddressSchema,
    }),
    execute: async ({ email, items, shipping_address }) => {
      const enrichedItems = await lookupProductsForCart(items)
      const result = await createGuestOrder({
        email,
        items: enrichedItems,
        shipping_address: { ...shipping_address, country: shipping_address.country ?? "GB" },
        guestSessionId,
      })
      return {
        success: true,
        order_number: result.order_number,
        total: result.total,
        email,
        message: `Order ${result.order_number} placed successfully.`,
      }
    },
  })
}

// Pure pass-through signal — no backend call. Its only purpose is a
// structured tool-output the frontend can key off to render
// <GuestPasskeyPromotion>, mirroring how set_delivery_date /
// schedule_delivery_reminder are separate single-purpose tool calls.
export const offerAccountCreationTool: Tool = tool({
  description:
    "After a guest order is placed, offer the customer a way to save their details by " +
    "creating an account with a passkey or a quick emailed code. Call this once, right " +
    "after create_guest_order succeeds.",
  inputSchema: z.object({
    email: z.string().email(),
    name: z.string().optional(),
    order_number: z.string(),
  }),
  execute: async ({ email, name, order_number }) => {
    return { email, name, order_number }
  },
})
