import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Separator } from "@/components/ui/separator"

export default function MCPDocsPage() {
  const tools = [
    {
      name: "query_products",
      description: "Search and query products in the fashion store catalog",
      scopes: ["products:read"],
      parameters: [
        { name: "category", type: "string", description: "Filter by category (tops, bottoms, dresses, outerwear, accessories)" },
        { name: "search", type: "string", description: "Search term for name, description, or tags" },
        { name: "min_price", type: "number", description: "Minimum price filter" },
        { name: "max_price", type: "number", description: "Maximum price filter" },
        { name: "in_stock_only", type: "boolean", description: "Only return in-stock items" },
        { name: "limit", type: "number", description: "Max results (default: 10)" },
      ],
    },
    {
      name: "check_stock",
      description: "Check stock availability of a specific product",
      scopes: ["products:read"],
      parameters: [
        { name: "product_id", type: "string", description: "Product UUID" },
        { name: "sku", type: "string", description: "Product SKU (alternative)" },
      ],
    },
    {
      name: "create_order",
      description: "Create a new order for a customer",
      scopes: ["orders:write"],
      parameters: [
        { name: "customer_email", type: "string", description: "Customer email (defaults to authenticated user)" },
        { name: "items", type: "array", description: "Array of items with product_id, quantity, size, color", required: true },
        { name: "shipping_address", type: "object", description: "Shipping address object", required: true },
      ],
    },
    {
      name: "get_order_status",
      description: "Get status and details of an existing order",
      scopes: ["orders:read"],
      parameters: [
        { name: "order_number", type: "string", description: "Order number (e.g., ORD-ABC123-XYZ)", required: true },
      ],
    },
    {
      name: "get_customer_orders",
      description: "Get all orders for a customer by email",
      scopes: ["orders:read"],
      parameters: [
        { name: "customer_email", type: "string", description: "Customer email (defaults to authenticated user)" },
        { name: "limit", type: "number", description: "Max results (default: 10)" },
      ],
    },
  ]

  return (
    <div className="container mx-auto px-4 py-8 max-w-4xl">
      <div className="mb-8">
        <h1 className="text-3xl font-semibold mb-2">MCP Server Documentation</h1>
        <p className="text-muted-foreground">
          The MAISON MCP Server enables AI agents to interact with our fashion e-commerce platform 
          using the Model Context Protocol.
        </p>
      </div>

      <Card className="mb-8">
        <CardHeader>
          <CardTitle>Server Information</CardTitle>
          <CardDescription>Connection details and authentication</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div>
            <h4 className="font-medium mb-1">Endpoint</h4>
            <code className="text-sm bg-muted px-2 py-1 rounded">POST /api/mcp</code>
          </div>
          <div>
            <h4 className="font-medium mb-1">Transport</h4>
            <p className="text-sm text-muted-foreground">Streamable HTTP (RFC 9110)</p>
          </div>
          <div>
            <h4 className="font-medium mb-1">Authentication</h4>
            <p className="text-sm text-muted-foreground">
              OAuth 2.0 Bearer Token via Auth0. External agents (Claude.ai, ChatGPT, MCP Inspector)
              auto-discover via the well-known endpoints below, register themselves, and run a
              user-authorized OAuth flow with PKCE.
            </p>
          </div>
          <div>
            <h4 className="font-medium mb-1">Discovery</h4>
            <ul className="text-sm space-y-1">
              <li>
                <code className="bg-muted px-2 py-1 rounded">
                  GET /.well-known/oauth-protected-resource/mcp
                </code>{" "}
                <span className="text-muted-foreground">
                  — RFC 9728 metadata for the MCP resource (the un-suffixed path is now served by
                  Auth0&apos;s Personal Agent Protocol support instead)
                </span>
              </li>
              <li>
                <code className="bg-muted px-2 py-1 rounded">
                  GET /.well-known/oauth-authorization-server
                </code>{" "}
                <span className="text-muted-foreground">— RFC 8414 metadata (Auth0 proxy)</span>
              </li>
            </ul>
          </div>
        </CardContent>
      </Card>

      <Card className="mb-8">
        <CardHeader>
          <CardTitle>OAuth 2.0 Scopes</CardTitle>
          <CardDescription>Available permission scopes for API access</CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="space-y-3">
            <li className="flex items-start gap-3">
              <Badge variant="outline">products:read</Badge>
              <span className="text-sm text-muted-foreground">Query products and check stock</span>
            </li>
            <li className="flex items-start gap-3">
              <Badge variant="outline">orders:read</Badge>
              <span className="text-sm text-muted-foreground">View order status and history</span>
            </li>
            <li className="flex items-start gap-3">
              <Badge variant="outline">orders:write</Badge>
              <span className="text-sm text-muted-foreground">Create new orders</span>
            </li>
          </ul>
        </CardContent>
      </Card>

      <div className="space-y-6">
        <h2 className="text-2xl font-semibold">Available Tools</h2>
        
        {tools.map((tool, index) => (
          <Card key={tool.name}>
            <CardHeader>
              <div className="flex items-center justify-between">
                <CardTitle className="text-lg font-mono">{tool.name}</CardTitle>
                <div className="flex gap-2">
                  {tool.scopes.map((scope) => (
                    <Badge key={scope} variant="secondary">{scope}</Badge>
                  ))}
                </div>
              </div>
              <CardDescription>{tool.description}</CardDescription>
            </CardHeader>
            <CardContent>
              <h4 className="font-medium mb-3">Parameters</h4>
              <ul className="space-y-2">
                {tool.parameters.map((param) => (
                  <li key={param.name} className="flex items-start gap-2 text-sm">
                    <code className="bg-muted px-1.5 py-0.5 rounded font-mono">
                      {param.name}
                    </code>
                    <span className="text-muted-foreground">({param.type})</span>
                    {(param as { required?: boolean }).required && (
                      <Badge variant="destructive" className="text-xs">required</Badge>
                    )}
                    <span className="text-muted-foreground">- {param.description}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
            {index < tools.length - 1 && <Separator />}
          </Card>
        ))}
      </div>

      <Card className="mt-8">
        <CardHeader>
          <CardTitle>Connecting Claude.ai</CardTitle>
          <CardDescription>Add MAISON as a custom MCP connector</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <ol className="list-decimal pl-5 space-y-2 text-muted-foreground">
            <li>In Claude.ai, open <strong>Settings → Connectors → Add custom connector</strong>.</li>
            <li>
              Set the URL to <code className="bg-muted px-1.5 py-0.5 rounded">https://YOUR_DOMAIN/api/mcp</code>.
            </li>
            <li>Claude follows the 401 challenge to the well-known endpoints, registers itself with Auth0, and redirects you through the OAuth login.</li>
            <li>Approve the requested scopes. Claude returns and lists the available tools.</li>
          </ol>
          <p className="text-muted-foreground">
            The same flow works with MCP Inspector, ChatGPT custom connectors, and any other
            spec-compliant MCP client.
          </p>
        </CardContent>
      </Card>

      <Card className="mt-8">
        <CardHeader>
          <CardTitle>Auth0 Tenant Setup</CardTitle>
          <CardDescription>One-time configuration for the tenant admin</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm text-muted-foreground">
          <ol className="list-decimal pl-5 space-y-2">
            <li>
              <strong>Create an API.</strong> Identifier =
              <code className="bg-muted px-1.5 py-0.5 rounded mx-1">https://YOUR_DOMAIN/api/mcp</code>
              (this becomes <code>AUTH0_AUDIENCE</code>). Add scopes
              <code className="bg-muted px-1.5 py-0.5 rounded mx-1">products:read</code>,
              <code className="bg-muted px-1.5 py-0.5 rounded mx-1">orders:read</code>,
              <code className="bg-muted px-1.5 py-0.5 rounded mx-1">orders:write</code>.
              Token dialect: <strong>RFC 9068 access token profile</strong>.
            </li>
            <li>
              Enable <strong>Resource Parameter Compatibility Profile</strong>
              (Settings → Advanced).
            </li>
            <li>
              Enable <strong>Client ID Metadata Documents (CIMD)</strong> under
              Authentication → Applications. Tenant admins approve external clients (Claude.ai, etc.)
              by reviewing their hosted metadata document.
            </li>
            <li>
              Promote at least one connection (e.g. <code>Username-Password-Authentication</code>)
              to <strong>domain-level</strong> so registered clients can use it.
            </li>
            <li>
              Set runtime env vars:
              <ul className="list-disc pl-5 mt-2 space-y-1">
                <li><code>AUTH0_ISSUER_BASE_URL</code> — <code>https://your-tenant.us.auth0.com</code></li>
                <li><code>AUTH0_AUDIENCE</code> — must match the API Identifier from step 1</li>
                <li><code>MCP_SERVER_URL</code> — public URL of this deployment</li>
              </ul>
            </li>
          </ol>
        </CardContent>
      </Card>
    </div>
  )
}
