import { NextRequest, NextResponse } from "next/server"
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js"
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js"
import {
  verifyAuth0Token,
  hasScope,
  extractBearerToken,
  type TokenPayload,
} from "@/lib/auth0-jwt"
import {
  toolDefinitions,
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

  // Register tools
  server.tool(
    "query_products",
    "Search and query products in the fashion store catalog",
    toolDefinitions.find((t) => t.name === "query_products")!.inputSchema,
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
        const products = await queryProducts(args as Parameters<typeof queryProducts>[0])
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
    toolDefinitions.find((t) => t.name === "check_stock")!.inputSchema,
    async (args) => {
      try {
        const result = await checkStock(args as Parameters<typeof checkStock>[0])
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
    toolDefinitions.find((t) => t.name === "create_order")!.inputSchema,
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
        const order = await createOrder(args as Parameters<typeof createOrder>[0])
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
    toolDefinitions.find((t) => t.name === "get_order_status")!.inputSchema,
    async (args) => {
      try {
        const { order, items } = await getOrderStatus(args as Parameters<typeof getOrderStatus>[0])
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
    toolDefinitions.find((t) => t.name === "get_customer_orders")!.inputSchema,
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
        const orders = await getCustomerOrders(args as Parameters<typeof getCustomerOrders>[0])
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

// Handle POST requests for MCP
export async function POST(request: NextRequest) {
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
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => crypto.randomUUID(),
  })

  await server.connect(transport)

  const body = await request.text()
  const response = await transport.handleRequest(request.method, request.headers, body)

  return new NextResponse(response.body, {
    status: response.status,
    headers: response.headers,
  })
}

// Handle GET requests for SSE streams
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

  // Verify Auth0 token if present
  let tokenPayload: TokenPayload | null = null
  const authHeader = request.headers.get("authorization")
  const token = extractBearerToken(authHeader)

  if (token) {
    try {
      tokenPayload = await verifyAuth0Token(token)
    } catch (error) {
      console.error("Token verification failed:", error)
    }
  }

  const server = createMcpServer(tokenPayload)
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: () => sessionId,
  })

  await server.connect(transport)

  const response = await transport.handleRequest(request.method, request.headers, "")

  return new NextResponse(response.body, {
    status: response.status,
    headers: response.headers,
  })
}

// Handle DELETE for session cleanup
export async function DELETE(request: NextRequest) {
  const sessionId = request.nextUrl.searchParams.get("sessionId")
  
  if (!sessionId) {
    return NextResponse.json({ error: "Missing sessionId" }, { status: 400 })
  }

  // Session cleanup would happen here
  return NextResponse.json({ message: "Session terminated" })
}
