import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { z } from "zod"

import { auth0Mcp } from "./auth0"
import {
  checkStock,
  createOrder,
  getCustomerOrders,
  getOrderStatus,
  queryProducts,
} from "./tools"

const queryProductsSchema = {
  category: z
    .string()
    .optional()
    .describe("Product category (tops, bottoms, dresses, outerwear, accessories)"),
  search: z.string().optional().describe("Search term for product name/description/tags"),
  min_price: z.number().optional().describe("Minimum price filter"),
  max_price: z.number().optional().describe("Maximum price filter"),
  in_stock_only: z.boolean().optional().describe("Only return products with stock > 0"),
  limit: z.number().optional().describe("Max number of products to return (default 10)"),
} as const

const checkStockSchema = {
  product_id: z.string().optional().describe("UUID of the product"),
  sku: z.string().optional().describe("SKU of the product (alternative to product_id)"),
} as const

const orderItemSchema = z.object({
  product_id: z.string().describe("Product UUID"),
  quantity: z.number().describe("Quantity to order"),
  size: z.string().optional().describe("Size selection"),
  color: z.string().optional().describe("Color selection"),
})

const shippingAddressSchema = z.object({
  first_name: z.string(),
  last_name: z.string(),
  address_line1: z.string(),
  address_line2: z.string().optional(),
  city: z.string(),
  state: z.string(),
  postal_code: z.string(),
  country: z.string().optional(),
})

const createOrderSchema = {
  customer_email: z
    .string()
    .optional()
    .describe(
      "Customer email. If omitted, the authenticated user's email from the access token is used.",
    ),
  items: z.array(orderItemSchema).describe("Items to order"),
  shipping_address: shippingAddressSchema.describe("Shipping address"),
} as const

const getOrderStatusSchema = {
  order_number: z.string().describe("Order number, e.g. ORD-ABC123-XYZ"),
} as const

const getCustomerOrdersSchema = {
  customer_email: z
    .string()
    .optional()
    .describe(
      "Customer email. If omitted, the authenticated user's email from the access token is used.",
    ),
  limit: z.number().optional().describe("Max number of orders to return (default 10)"),
} as const

function jsonContent(value: unknown) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }],
  }
}

function errorContent(error: unknown) {
  return {
    content: [
      {
        type: "text" as const,
        text: `Error: ${error instanceof Error ? error.message : "Unknown error"}`,
      },
    ],
    isError: true,
  }
}

export function registerTools(server: McpServer) {
  server.registerTool(
    "query_products",
    {
      title: "Query Products",
      description: "Search and filter products in the fashion catalog.",
      inputSchema: queryProductsSchema,
      annotations: { readOnlyHint: true },
    },
    auth0Mcp.requireScopes<typeof queryProductsSchema>(
      ["products:read"],
      async (args) => {
        try {
          const products = await queryProducts(args)
          return jsonContent({
            count: products.length,
            products: products.map((p) => ({
              id: p.id,
              name: p.name,
              price: p.price,
              category: p.category,
              stock_quantity: p.stock_quantity,
              colors: p.colors,
              sizes: p.sizes,
            })),
          })
        } catch (error) {
          return errorContent(error)
        }
      },
    ),
  )

  server.registerTool(
    "check_stock",
    {
      title: "Check Stock",
      description: "Check stock availability for a product by ID or SKU.",
      inputSchema: checkStockSchema,
      annotations: { readOnlyHint: true },
    },
    auth0Mcp.requireScopes<typeof checkStockSchema>(["products:read"], async (args) => {
      try {
        const result = await checkStock(args)
        return jsonContent({
          product_name: result.product.name,
          sku: result.product.sku,
          price: result.product.price,
          in_stock: result.in_stock,
          stock_quantity: result.stock_quantity,
          available_sizes: result.product.sizes,
          available_colors: result.product.colors,
        })
      } catch (error) {
        return errorContent(error)
      }
    }),
  )

  server.registerTool(
    "create_order",
    {
      title: "Create Order",
      description:
        "Place a new order for the authenticated customer. Caller's email from the access token is preferred.",
      inputSchema: createOrderSchema,
      annotations: { readOnlyHint: false },
    },
    auth0Mcp.requireScopes<typeof createOrderSchema>(
      ["orders:write"],
      async (args, { authInfo }) => {
        const tokenEmail = authInfo.extra.email
        const customerEmail = tokenEmail || args.customer_email
        if (!customerEmail) {
          return errorContent(
            new Error(
              "No customer email available. Token did not include 'email' claim and no customer_email was supplied.",
            ),
          )
        }
        try {
          const order = await createOrder({
            customer_email: customerEmail,
            items: args.items,
            shipping_address: args.shipping_address,
          })
          return jsonContent({
            success: true,
            order_number: order.order_number,
            status: order.status,
            total: order.total,
            message: `Order ${order.order_number} created successfully.`,
          })
        } catch (error) {
          return errorContent(error)
        }
      },
    ),
  )

  server.registerTool(
    "get_order_status",
    {
      title: "Get Order Status",
      description: "Get the status and line items of an order by order number.",
      inputSchema: getOrderStatusSchema,
      annotations: { readOnlyHint: true },
    },
    auth0Mcp.requireScopes<typeof getOrderStatusSchema>(
      ["orders:read"],
      async (args) => {
        try {
          const { order, items } = await getOrderStatus(args)
          return jsonContent({
            order_number: order.order_number,
            status: order.status,
            payment_status: order.payment_status,
            subtotal: order.subtotal,
            tax: order.tax,
            shipping_cost: order.shipping_cost,
            total: order.total,
            created_at: order.created_at,
            items: items.map((i) => ({
              product_name: i.product_name,
              quantity: i.quantity,
              size: i.size,
              color: i.color,
              unit_price: i.unit_price,
              total_price: i.total_price,
            })),
          })
        } catch (error) {
          return errorContent(error)
        }
      },
    ),
  )

  server.registerTool(
    "get_customer_orders",
    {
      title: "Get Customer Orders",
      description:
        "List orders for the authenticated customer. Caller's email from the access token is preferred.",
      inputSchema: getCustomerOrdersSchema,
      annotations: { readOnlyHint: true },
    },
    auth0Mcp.requireScopes<typeof getCustomerOrdersSchema>(
      ["orders:read"],
      async (args, { authInfo }) => {
        const tokenEmail = authInfo.extra.email
        const customerEmail = tokenEmail || args.customer_email
        if (!customerEmail) {
          return errorContent(
            new Error(
              "No customer email available. Token did not include 'email' claim and no customer_email was supplied.",
            ),
          )
        }
        try {
          const orders = await getCustomerOrders({
            customer_email: customerEmail,
            limit: args.limit,
          })
          return jsonContent({
            count: orders.length,
            orders: orders.map(({ order, items }) => ({
              order_number: order.order_number,
              status: order.status,
              total: order.total,
              created_at: order.created_at,
              items_count: items.length,
            })),
          })
        } catch (error) {
          return errorContent(error)
        }
      },
    ),
  )
}
