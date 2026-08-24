import "server-only"
import { cookies } from "next/headers"
import { decodeJwt } from "jose"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { tool, jsonSchema, type Tool } from "ai"

interface TextContent {
  type: "text"
  text: string
}

import { getWebDpopKeyPair, signDpopProof } from "@/lib/dpop"
import { logAgentClaims } from "@/lib/agent/debug-claims"

const APP_BASE_URL =
  process.env.APP_BASE_URL ||
  (process.env.VERCEL_URL ? `https://${process.env.VERCEL_URL}` : "http://localhost:3000")

interface McpSessionTools {
  client: Client
  tools: Record<string, Tool>
  close: () => Promise<void>
}

// Cookie names shared with the bridge routes
// (app/api/auth/agent/mcp-bridge/{start,callback}/route.ts).
export const AGENT_BRIDGE_STATE_COOKIE = "agent_bridge_state"
export const AGENT_MCP_ACCESS_COOKIE = "agent_mcp_at"

// Thrown when the agent needs an MCP-audience token for a signed-in shopper
// but hasn't yet been bridged into "Maison Agent" (its own client, separate
// from the shopper's "Maison" web session) via the redirect flow in
// app/api/auth/agent/mcp-bridge/*. Callers should check for
// AGENT_MCP_ACCESS_COOKIE up front rather than relying on this being thrown
// mid-request — see app/api/agent/route.ts.
export class AgentBridgeRequiredError extends Error {
  constructor() {
    super("Agent MCP bridge not established for this shopper")
  }
}

// "Maison Agent" is a separate Auth0 client from the one the shopper is
// actually logged into ("Maison") — deliberately so, per Auth0's Agents as
// Principal model: it has its own registered agent identity, so tokens
// issued through it carry act.sub = the agent alongside sub = the shopper,
// distinct from the shopper's own direct calls (which never go through this
// client). Refresh tokens are bound to the client that requested them, so
// there's no way to get "Maison Agent" a token for this shopper except by
// sending it through its own OAuth authorization step — done once via a
// redirect (app/api/auth/agent/mcp-bridge/{start,callback}/route.ts).
//
// That exchange doesn't come back with a refresh_token for this client even
// though offline_access is requested and allowed on the resource server —
// every other prerequisite checks out, so this looks like a limitation of
// agent-linked clients specifically (Agents as Principal is Early Access).
// Rather than chase that, the callback stores the access token itself
// (AGENT_MCP_ACCESS_COOKIE, cookie maxAge matching its ~24h expires_in) —
// once it expires, the cookie just disappears and AgentDialog's silent
// hidden-iframe bridge (or the initiate_agent_login fallback) re-runs.
// True when the bridge cookie is missing, or minted for a different user
// than the one currently signed in. The cookie's lifetime is otherwise
// decoupled from the shopper's actual session — nothing clears it on logout,
// and a token that's still signature-valid and unexpired sails through the
// MCP resource server's check (signature/audience/expiry only, no user
// lookup) even after the account it points at is gone or has changed. That
// staleness only surfaces later, when Auth0's OBO exchange to the Orders API
// tries to resolve `sub` to a real user and fails ("The user is not found").
// Checking this up front avoids handing out a token doomed to fail exchange.
export function isAgentBridgeStale(
  cookieValue: string | undefined,
  currentUserSub: string,
): boolean {
  if (!cookieValue) return true
  try {
    return decodeJwt(cookieValue).sub !== currentUserSub
  } catch {
    return true
  }
}

export async function getMcpAccessToken(): Promise<string> {
  const jar = await cookies()
  const accessToken = jar.get(AGENT_MCP_ACCESS_COOKIE)?.value
  if (!accessToken) throw new AgentBridgeRequiredError()
  logAgentClaims("hop 1 reuse — mcp-client.getMcpAccessToken (Maison Agent)", accessToken)
  return accessToken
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

