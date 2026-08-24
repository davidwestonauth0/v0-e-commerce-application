import { tool, type Tool } from "ai"
import { z } from "zod"

import { checkStock, queryProducts } from "@/lib/mcp/tools"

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

// Pure pass-through signal — no backend call. Guests can browse and get
// help via query_products/check_stock, but placing an order requires a real
// Auth0 identity (matching every other order path — regular checkout, the
// raw MCP server, the CIBA high-value flow all go through Auth0 and the
// MCP↔Orders token-exchange model; guest orders with only a guest_sid
// cookie were the one exception). This tool's only purpose is a structured
// tool-output the frontend keys off to render <GuestLoginPrompt> — mirroring
// how set_delivery_date/schedule_delivery_reminder are separate
// single-purpose tool calls.
export const startGuestLoginTool: Tool = tool({
  description:
    "Call this when a guest shopper is ready to check out. Sign-in is required before any " +
    "order can be placed — this surfaces the sign-in options (passkey, emailed code, or " +
    "redirect to account sign-in). Pass along the email/name if already mentioned in " +
    "conversation so the shopper doesn't have to repeat themselves.",
  inputSchema: z.object({
    email: z.string().email().optional(),
    name: z.string().optional(),
  }),
  execute: async ({ email, name }) => {
    return { email, name }
  },
})
