import { NextRequest, NextResponse } from "next/server"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js"
import { z } from "zod"
import {
  verifyAuth0Token,
  hasScope,
  extractBearerToken,
  type TokenPayload,
} from "@/lib/auth0-jwt"
import {
  queryProducts,
  checkStock,
  createOrder,
  getOrderStatus,
  getCustomerOrders,
} from "@/lib/mcp/tools"

// Required scopes for each tool
const toolScopes: Record<string, string[]> = {
  query_products: ["products:read"],
  check_stock: ["products:read"],
  create_order: ["orders:write"],
  get_order_status: ["orders:read"],
  get_customer_orders: ["orders:read"],
}

function createMcpServer(tokenPayload: TokenPayload | null) {
  const server = new McpServer({
    name: "MAISON Fashion Store MCP Server",
    version: "1.0.0",
  })

  // Register tools with raw Zod shapes (not ZodObject)
  server.tool(
    "query_products",
    "Search and query products in the fashion store catalog",
    {
      category: z.string().optional().describe("Product category to filter by (tops, bottoms, dresses, outerwear, accessories)"),
      search: z.string().optional().describe("Search term to find products by name, description, or tags"),
      min_price: z.number().optional().describe("Minimum price filter"),
      max_price: z.number().optional().describe("Maximum price filter"),
      in_stock_only: z.boolean().optional().describe("Only return products that are in stock"),
      limit: z.number().optional().describe("Maximum number of products to return (default: 10)"),
    },
    async (args) => {
      const requiredScopes = toolScopes["query_products"]
      if (tokenPayload && requiredScopes.length > 0) {
        const hasRequiredScope = requiredScopes.some((scope) => hasScope(tokenPayload, scope))
        if (!hasRequiredScope) {
          return {
            content: [{ type: "text", text: `Error: Missing required scope. Need one of: ${requiredScopes.join(", ")}` }],
            isError: true,
          }
        }
      }

      try {
        const products = await queryProducts(args)
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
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
                },
                null,
                2
              ),
            },
          ],
        }
      } catch (error) {
        return {
          content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : "Unknown error"}` }],
          isError: true,
        }
      }
    }
  )

  server.tool(
    "check_stock",
    "Check the stock availability of a specific product",
    {
      product_id: z.string().optional().describe("The UUID of the product to check"),
      sku: z.string().optional().describe("The SKU of the product to check (alternative to product_id)"),
    },
    async (args) => {
      try {
        const result = await checkStock(args)
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  product_name: result.product.name,
                  sku: result.product.sku,
                  price: result.product.price,
                  in_stock: result.in_stock,
                  stock_quantity: result.stock_quantity,
                  available_sizes: result.product.sizes,
                  available_colors: result.product.colors,
                },
                null,
                2
              ),
            },
          ],
        }
      } catch (error) {
        return {
          content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : "Unknown error"}` }],
          isError: true,
        }
      }
    }
  )

  server.tool(
    "create_order",
    "Create a new order for a customer",
    {
      customer_email: z.string().describe("Email address of the customer"),
      items: z.array(z.object({
        product_id: z.string().describe("Product UUID"),
        quantity: z.number().describe("Quantity to order"),
        size: z.string().optional().describe("Size selection (if applicable)"),
        color: z.string().optional().describe("Color selection (if applicable)"),
      })).describe("Array of items to order"),
      shipping_address: z.object({
        first_name: z.string(),
        last_name: z.string(),
        address_line1: z.string(),
        address_line2: z.string().optional(),
        city: z.string(),
        state: z.string(),
        postal_code: z.string(),
        country: z.string().optional(),
      }).describe("Shipping address for the order"),
    },
    async (args) => {
      const requiredScopes = toolScopes["create_order"]
      if (!tokenPayload) {
        return {
          content: [{ type: "text", text: "Error: Authentication required to create orders" }],
          isError: true,
        }
      }
      
      const hasRequiredScope = requiredScopes.some((scope) => hasScope(tokenPayload, scope))
      if (!hasRequiredScope) {
        return {
          content: [{ type: "text", text: `Error: Missing required scope. Need one of: ${requiredScopes.join(", ")}` }],
          isError: true,
        }
      }

      try {
        const order = await createOrder(args)
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  success: true,
                  order_number: order.order_number,
                  status: order.status,
                  total: order.total,
                  message: `Order ${order.order_number} created successfully!`,
                },
                null,
                2
              ),
            },
          ],
        }
      } catch (error) {
        return {
          content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : "Unknown error"}` }],
          isError: true,
        }
      }
    }
  )

  server.tool(
    "get_order_status",
    "Get the status of an existing order",
    {
      order_number: z.string().describe("The order number (e.g., ORD-ABC123-XYZ)"),
    },
    async (args) => {
      try {
        const { order, items } = await getOrderStatus(args)
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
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
                },
                null,
                2
              ),
            },
          ],
        }
      } catch (error) {
        return {
          content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : "Unknown error"}` }],
          isError: true,
        }
      }
    }
  )

  server.tool(
    "get_customer_orders",
    "Get all orders for a customer",
    {
      customer_email: z.string().describe("Email address of the customer"),
      limit: z.number().optional().describe("Maximum number of orders to return (default: 10)"),
    },
    async (args) => {
      const requiredScopes = toolScopes["get_customer_orders"]
      if (!tokenPayload) {
        return {
          content: [{ type: "text", text: "Error: Authentication required to view customer orders" }],
          isError: true,
        }
      }
      
      const hasRequiredScope = requiredScopes.some((scope) => hasScope(tokenPayload, scope))
      if (!hasRequiredScope) {
        return {
          content: [{ type: "text", text: `Error: Missing required scope. Need one of: ${requiredScopes.join(", ")}` }],
          isError: true,
        }
      }

      try {
        const orders = await getCustomerOrders(args)
        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(
                {
                  count: orders.length,
                  orders: orders.map(({ order, items }) => ({
                    order_number: order.order_number,
                    status: order.status,
                    total: order.total,
                    created_at: order.created_at,
                    items_count: items.length,
                  })),
                },
                null,
                2
              ),
            },
          ],
        }
      } catch (error) {
        return {
          content: [{ type: "text", text: `Error: ${error instanceof Error ? error.message : "Unknown error"}` }],
          isError: true,
        }
      }
    }
  )

  return server
}

// Handle all HTTP methods for MCP
async function handleMcpRequest(request: NextRequest) {
  // Verify Auth0 token if present
  let tokenPayload: TokenPayload | null = null
  const authHeader = request.headers.get("authorization")
  const token = extractBearerToken(authHeader)

  if (token) {
    try {
      tokenPayload = await verifyAuth0Token(token)
    } catch (error) {
      console.error("Token verification failed:", error)
      // Continue without authentication for public endpoints
    }
  }

  const server = createMcpServer(tokenPayload)
  const transport = new WebStandardStreamableHTTPServerTransport({
    sessionIdGenerator: () => crypto.randomUUID(),
  })

  await server.connect(transport)

  // Use the Web Standard handleRequest which accepts a Request object
  const response = await transport.handleRequest(request as unknown as Request)

  return response
}

export async function POST(request: NextRequest) {
  return handleMcpRequest(request)
}

export async function GET(request: NextRequest) {
  // Check for session ID in query params for reconnection
  const sessionId = request.nextUrl.searchParams.get("sessionId")
  
  if (!sessionId) {
    return NextResponse.json(
      { 
        error: "Missing sessionId",
        message: "MCP server requires a sessionId query parameter for SSE connections" 
      },
      { status: 400 }
    )
  }

  return handleMcpRequest(request)
}

export async function DELETE(request: NextRequest) {
  const sessionId = request.nextUrl.searchParams.get("sessionId")
  
  if (!sessionId) {
    return NextResponse.json({ error: "Missing sessionId" }, { status: 400 })
  }

  // Session cleanup would happen here
  return NextResponse.json({ message: "Session terminated" })
}
