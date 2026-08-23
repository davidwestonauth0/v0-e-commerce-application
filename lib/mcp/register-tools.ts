import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { z } from "zod"

import { auth0Mcp } from "./auth0"
import {
  checkStock,
  lookupProductsForCart,
  queryProducts,
} from "./tools"
import {
  mcpCreateOrder,
  mcpFindOrderByNumber,
  mcpListOrders,
} from "./orders-client"
import {
  startPasswordlessSignup,
  verifyPasswordlessOtp,
  startPasskeyRegistration,
  completePasskeyRegistration,
} from "./signup"
import { startCibaRequest, pollCibaRequest } from "./ciba"
import { storePendingOrder, getPendingOrder, clearPendingOrder } from "./pending-orders"

const ORDER_APPROVAL_THRESHOLD = Number(process.env.ORDER_APPROVAL_THRESHOLD ?? "500")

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
              image_url: p.images?.[0] ?? null,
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
        try {
          const enrichedItems = await lookupProductsForCart(args.items)

          const estimatedTotal = enrichedItems.reduce(
            (sum, item) => sum + item.unit_price * item.quantity,
            0,
          )

          if (estimatedTotal > ORDER_APPROVAL_THRESHOLD) {
            const itemCount = enrichedItems.reduce((n, i) => n + i.quantity, 0)
            const ciba = await startCibaRequest({
              userSub: authInfo.extra.sub,
              total: estimatedTotal,
              itemCount,
            })

            storePendingOrder(ciba.auth_req_id, {
              userSub: authInfo.extra.sub,
              orderInput: {
                items: enrichedItems,
                shipping_address: {
                  first_name: args.shipping_address.first_name,
                  last_name: args.shipping_address.last_name,
                  address_line1: args.shipping_address.address_line1,
                  address_line2: args.shipping_address.address_line2,
                  city: args.shipping_address.city,
                  state: args.shipping_address.state,
                  postal_code: args.shipping_address.postal_code,
                  country: args.shipping_address.country ?? "GB",
                },
              },
              total: estimatedTotal,
              expiresAt: Date.now() + ciba.expires_in * 1000,
            })

            return jsonContent({
              requires_approval: true,
              auth_req_id: ciba.auth_req_id,
              expires_in: ciba.expires_in,
              estimated_total: estimatedTotal,
              message:
                `Order total £${estimatedTotal.toFixed(2)} exceeds the approval limit. ` +
                `An approval email has been sent to the account holder. ` +
                `Ask them to approve it, then call confirm_approved_order with ` +
                `auth_req_id "${ciba.auth_req_id}".`,
            })
          }

          const order = await mcpCreateOrder(authInfo.token, {
            items: enrichedItems,
            shipping_address: {
              first_name: args.shipping_address.first_name,
              last_name: args.shipping_address.last_name,
              address_line1: args.shipping_address.address_line1,
              address_line2: args.shipping_address.address_line2,
              city: args.shipping_address.city,
              state: args.shipping_address.state,
              postal_code: args.shipping_address.postal_code,
              country: args.shipping_address.country ?? "GB",
            },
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

  const confirmOrderSchema = {
    auth_req_id: z
      .string()
      .describe("The auth_req_id returned by create_order when approval was required."),
  } as const

  server.registerTool(
    "confirm_approved_order",
    {
      title: "Confirm Approved Order",
      description:
        "Checks whether a high-value purchase has been approved by the account holder " +
        "via email, then places the order if so. Call this after create_order returns " +
        "requires_approval: true, once the user tells you they have approved the request.",
      inputSchema: confirmOrderSchema,
      annotations: { readOnlyHint: false },
    },
    auth0Mcp.requireScopes<typeof confirmOrderSchema>(
      ["orders:write"],
      async (args, { authInfo }) => {
        try {
          const pending = getPendingOrder(args.auth_req_id)
          if (!pending) {
            return errorContent(
              new Error(
                "No pending order found for this auth_req_id — it may have expired. " +
                  "Please start over with create_order.",
              ),
            )
          }

          if (pending.userSub !== authInfo.extra.sub) {
            return errorContent(new Error("This order belongs to a different user."))
          }

          const poll = await pollCibaRequest(args.auth_req_id)

          if (poll.status === "pending") {
            return jsonContent({
              status: "pending",
              message:
                "Approval is still pending — the account holder has not yet responded " +
                "to the email. Try again after they confirm.",
            })
          }

          if (poll.status === "denied") {
            clearPendingOrder(args.auth_req_id)
            return jsonContent({
              status: "denied",
              message: `Purchase was declined: ${poll.reason}`,
            })
          }

          // Approved — place the order using the caller's fresh MCP token.
          clearPendingOrder(args.auth_req_id)
          const order = await mcpCreateOrder(authInfo.token, pending.orderInput)
          return jsonContent({
            success: true,
            status: "approved",
            order_number: order.order_number,
            order_status: order.status,
            total: order.total,
            message: `Purchase approved. Order ${order.order_number} placed successfully.`,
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
      async (args, { authInfo }) => {
        try {
          const order = await mcpFindOrderByNumber(authInfo.token, args.order_number)
          if (!order) {
            return errorContent(new Error(`Order ${args.order_number} not found`))
          }
          return jsonContent({
            order_number: order.order_number,
            status: order.status,
            payment_status: order.payment_status,
            subtotal: order.subtotal,
            tax: order.tax,
            shipping_cost: order.shipping_cost,
            total: order.total,
            created_at: order.created_at,
            shipping_address: order.shipping_address,
            items: order.order_items.map((i) => ({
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
        try {
          const all = await mcpListOrders(authInfo.token)
          const limit = args.limit ?? 10
          const orders = all.slice(0, limit)
          return jsonContent({
            count: orders.length,
            orders: orders.map((o) => ({
              order_number: o.order_number,
              status: o.status,
              total: o.total,
              created_at: o.created_at,
              items_count: o.order_items.length,
              shipping_address: o.shipping_address,
            })),
          })
        } catch (error) {
          return errorContent(error)
        }
      },
    ),
  )

  // ── Signup tools (no auth required) ────────────────────────────────────────
  //
  // Passkey flow (2 steps, browser relay required between them):
  //   1. signup_passkey_start   → returns WebAuthn creation options + auth_session
  //   2. [browser calls startRegistration() with those options]
  //   3. signup_passkey_complete → exchanges the credential for tokens
  //
  // Passwordless flow (2 steps, fully server-side):
  //   1. signup_passwordless_start  → Auth0 sends OTP to email / SMS
  //   2. signup_passwordless_verify → exchanges the OTP for tokens

  const signupPasskeyStartSchema = {
    email: z.string().email().optional().describe("Email address for the new account"),
    name: z.string().optional().describe("Display name for the new account"),
  } as const

  server.registerTool(
    "signup_passkey_start",
    {
      title: "Start Passkey Sign-Up",
      description:
        "Begins passkey (WebAuthn) registration for a new user. " +
        "Returns authn_params_public_key — the WebAuthn creation options the browser " +
        "must process with navigator.credentials.create() — and an auth_session token " +
        "to pass to signup_passkey_complete once the browser ceremony is done.",
      inputSchema: signupPasskeyStartSchema,
      annotations: { readOnlyHint: false },
    },
    async (args) => {
      try {
        const result = await startPasskeyRegistration({
          email: args.email,
          name: args.name,
        })
        return jsonContent({
          auth_session: result.auth_session,
          authn_params_public_key: result.authn_params_public_key,
          instructions:
            "Pass authn_params_public_key to startRegistration() in the browser, " +
            "then call signup_passkey_complete with the credential response and auth_session.",
        })
      } catch (error) {
        return errorContent(error)
      }
    },
  )

  const signupPasskeyCompleteSchema = {
    auth_session: z
      .string()
      .describe("The auth_session value returned by signup_passkey_start"),
    authn_response: z
      .union([z.string(), z.record(z.unknown())])
      .describe(
        "The credential object returned by startRegistration() / navigator.credentials.create(). " +
          "Pass it as-is (object or JSON string).",
      ),
  } as const

  server.registerTool(
    "signup_passkey_complete",
    {
      title: "Complete Passkey Sign-Up",
      description:
        "Completes passkey (WebAuthn) registration by exchanging the browser's " +
        "credential response and auth_session for Auth0 tokens. " +
        "Call this after the browser has finished the navigator.credentials.create() ceremony.",
      inputSchema: signupPasskeyCompleteSchema,
      annotations: { readOnlyHint: false },
    },
    async (args) => {
      try {
        const tokens = await completePasskeyRegistration({
          authSession: args.auth_session,
          authnResponse: args.authn_response,
        })
        return jsonContent({
          token_type: tokens.token_type,
          expires_in: tokens.expires_in,
          scope: tokens.scope,
          // Return the access token so the caller can use the MCP server.
          // Omit id_token to avoid leaking PII in conversation context.
          access_token: tokens.access_token,
        })
      } catch (error) {
        return errorContent(error)
      }
    },
  )

  const signupPasswordlessStartSchema = {
    connection: z
      .enum(["email", "sms"])
      .describe('Delivery channel: "email" sends an OTP to the email address, "sms" to the phone number'),
    email: z
      .string()
      .email()
      .optional()
      .describe("Required when connection is email"),
    phone: z
      .string()
      .optional()
      .describe('Required when connection is sms — E.164 format, e.g. "+14155552671"'),
  } as const

  server.registerTool(
    "signup_passwordless_start",
    {
      title: "Start Passwordless Sign-Up",
      description:
        "Sends a one-time passcode (OTP) to the user's email address or phone number. " +
        "Works for both new sign-ups and returning users (Auth0 creates the account if it " +
        "doesn't exist). After calling this, ask the user for the OTP and pass it to " +
        "signup_passwordless_verify.",
      inputSchema: signupPasswordlessStartSchema,
      annotations: { readOnlyHint: false },
    },
    async (args) => {
      try {
        await startPasswordlessSignup({
          connection: args.connection,
          email: args.email,
          phone: args.phone,
        })
        const destination = args.connection === "email" ? args.email : args.phone
        return jsonContent({
          sent: true,
          destination,
          message: `OTP sent to ${destination}. Ask the user for the code, then call signup_passwordless_verify.`,
        })
      } catch (error) {
        return errorContent(error)
      }
    },
  )

  const signupPasswordlessVerifySchema = {
    connection: z.enum(["email", "sms"]).describe("Must match the value used in signup_passwordless_start"),
    email: z.string().email().optional().describe("Required when connection is email"),
    phone: z.string().optional().describe("Required when connection is sms"),
    otp: z.string().describe("The one-time passcode the user received"),
  } as const

  server.registerTool(
    "signup_passwordless_verify",
    {
      title: "Verify Passwordless OTP",
      description:
        "Verifies the OTP sent by signup_passwordless_start and returns Auth0 tokens. " +
        "The access_token in the response can be used to authenticate subsequent MCP tool calls.",
      inputSchema: signupPasswordlessVerifySchema,
      annotations: { readOnlyHint: false },
    },
    async (args) => {
      try {
        const tokens = await verifyPasswordlessOtp({
          connection: args.connection,
          email: args.email,
          phone: args.phone,
          otp: args.otp,
        })
        return jsonContent({
          token_type: tokens.token_type,
          expires_in: tokens.expires_in,
          scope: tokens.scope,
          access_token: tokens.access_token,
        })
      } catch (error) {
        return errorContent(error)
      }
    },
  )
}
