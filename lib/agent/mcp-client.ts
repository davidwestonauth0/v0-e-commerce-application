import "server-only"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { tool, jsonSchema, type Tool } from "ai"

interface TextContent {
  type: "text"
  text: string
}

import { auth0 } from "@/lib/auth0"
import { MCP_AUDIENCE } from "@/lib/mcp/config"
import { getWebDpopKeyPair, signDpopProof } from "@/lib/dpop"

const MCP_SCOPE = "openid profile email products:read orders:read orders:write"

const APP_BASE_URL =
  process.env.APP_BASE_URL ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000")

interface McpSessionTools {
  client: Client
  tools: Record<string, Tool>
  close: () => Promise<void>
}

async function getMcpAccessToken(): Promise<string> {
  if (!auth0) throw new Error("Auth0 is not configured")
  if (!MCP_AUDIENCE) throw new Error("MCP_AUDIENCE is not configured")
  const result = await auth0.getAccessToken({
    audience: MCP_AUDIENCE,
    scope: MCP_SCOPE,
    refresh: true,
  })
  return result.token
}

/**
 * Open an MCP HTTP client to the local /api/mcp endpoint, authenticating with
 * a DPoP-bound access token for the MCP audience. Returns the connected client
 * plus a Vercel AI SDK tool map derived from the MCP tools the server exposes.
 */
export async function openMcpSession(): Promise<McpSessionTools> {
  const accessToken = await getMcpAccessToken()
  const keyPair = await getWebDpopKeyPair()

  const url = new URL(`${APP_BASE_URL}/api/mcp`)

  const customFetch: typeof fetch = async (info, init) => {
    const targetUrl =
      typeof info === "string"
        ? info
        : info instanceof URL
          ? info.toString()
          : info.url
    const method = (init?.method || "GET").toUpperCase()
    const dpop = await signDpopProof({
      keyPair,
      htm: method,
      htu: targetUrl,
      accessToken,
    })
    // mcp-handler's withMcpAuth only extracts tokens from a `Bearer` scheme,
    // so even though the access token is DPoP-bound we send it as Bearer.
    // The DPoP proof is still attached for any downstream consumer that wants it.
    const headers = new Headers(init?.headers ?? {})
    headers.set("Authorization", `Bearer ${accessToken}`)
    headers.set("DPoP", dpop)
    return fetch(info, { ...init, headers })
  }

  const transport = new StreamableHTTPClientTransport(url, {
    fetch: customFetch,
  })
  const client = new Client(
    { name: "maison-in-app-agent", version: "1.0.0" },
    { capabilities: {} },
  )
  await client.connect(transport)

  const { tools: mcpTools } = await client.listTools()

  const aiTools: Record<string, Tool> = {}
  for (const t of mcpTools) {
    aiTools[t.name] = tool({
      description: t.description ?? t.title ?? t.name,
      inputSchema: jsonSchema(t.inputSchema as Parameters<typeof jsonSchema>[0]),
      execute: async (args) => {
        const result = await client.callTool({
          name: t.name,
          arguments: args as Record<string, unknown>,
        })
        const content = (result.content as unknown as TextContent[] | undefined) || []
        const text = content
          .filter((c) => c.type === "text")
          .map((c) => c.text)
          .join("\n")
        if (result.isError) {
          throw new Error(text || `Tool ${t.name} failed`)
        }
        try {
          return JSON.parse(text)
        } catch {
          return { result: text }
        }
      },
    })
  }

  return {
    client,
    tools: aiTools,
    close: async () => {
      try {
        await client.close()
      } catch {
        /* ignore */
      }
    },
  }
}

