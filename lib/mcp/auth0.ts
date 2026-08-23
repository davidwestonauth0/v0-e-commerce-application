import { ApiClient, VerifyAccessTokenError } from "@auth0/auth0-api-js"
import { InvalidTokenError } from "@modelcontextprotocol/sdk/server/auth/errors.js"
import type { ToolCallback } from "@modelcontextprotocol/sdk/server/mcp.js"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import type { AuthInfo } from "@modelcontextprotocol/sdk/server/auth/types.js"
import type { z, ZodRawShape, ZodTypeAny } from "zod"

import { AUTH0_DOMAIN, MCP_AUDIENCE, isMcpAuthConfigured } from "./config"

export interface McpAuth extends AuthInfo {
  extra: {
    sub: string
    client_id?: string
    azp?: string
    name?: string
    email?: string
  }
}

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === "string" && value.length > 0

let apiClient: ApiClient | null = null

function getApiClient(): ApiClient {
  if (!isMcpAuthConfigured) {
    throw new Error(
      "MCP auth is not configured. Set AUTH0_ISSUER_BASE_URL and AUTH0_AUDIENCE.",
    )
  }
  if (!apiClient) {
    apiClient = new ApiClient({ domain: AUTH0_DOMAIN, audience: MCP_AUDIENCE })
  }
  return apiClient
}

export interface DpopVerifyContext {
  proof: string
  httpMethod: string
  httpUrl: string
}

export async function verify(
  token: string,
  dpop?: DpopVerifyContext,
): Promise<McpAuth> {
  try {
    const decoded = dpop
      ? await getApiClient().verifyAccessToken({
          accessToken: token,
          scheme: "dpop",
          dpopProof: dpop.proof,
          httpMethod: dpop.httpMethod,
          httpUrl: dpop.httpUrl,
        })
      : await getApiClient().verifyAccessToken({ accessToken: token })

    if (!isNonEmptyString(decoded.sub)) {
      throw new InvalidTokenError("Token is missing 'sub' claim")
    }

    // Debug-only visibility into what every MCP caller actually presents —
    // ours (via the agent bridge) or a 3rd-party client (§8). A call that
    // went through an agent-linked client carries `act`; one that didn't
    // (e.g. a raw MCP Inspector session) has no `act` claim at all.
    console.log("[agents-as-principal] incoming MCP call", {
      sub: decoded.sub,
      sub_profile: (decoded as { sub_profile?: string }).sub_profile ?? "(none)",
      act: (decoded as { act?: unknown }).act ?? "(no act claim)",
      client_profile: (decoded as { client_profile?: string }).client_profile ?? "(none)",
      client_id: decoded.client_id ?? decoded.azp,
    })

    let clientId: string | null = null
    if (isNonEmptyString(decoded.client_id)) clientId = decoded.client_id
    else if (isNonEmptyString(decoded.azp)) clientId = decoded.azp

    if (!clientId) {
      throw new InvalidTokenError("Token is missing 'client_id' or 'azp' claim")
    }

    return {
      token,
      clientId,
      scopes:
        typeof decoded.scope === "string"
          ? decoded.scope.split(" ").filter(Boolean)
          : [],
      ...(decoded.exp && { expiresAt: decoded.exp }),
      extra: {
        sub: decoded.sub,
        ...(isNonEmptyString(decoded.client_id) && { client_id: decoded.client_id }),
        ...(isNonEmptyString(decoded.azp) && { azp: decoded.azp }),
        ...(isNonEmptyString((decoded as { name?: unknown }).name) && {
          name: (decoded as { name: string }).name,
        }),
        ...(isNonEmptyString((decoded as { email?: unknown }).email) && {
          email: (decoded as { email: string }).email,
        }),
      },
    }
  } catch (error) {
    if (error instanceof VerifyAccessTokenError) {
      throw new InvalidTokenError(error.message)
    }
    throw error
  }
}

export function requireScopes<T extends ZodRawShape>(
  requiredScopes: readonly string[],
  handler: (
    args: z.objectOutputType<T, ZodTypeAny>,
    extra: { authInfo: McpAuth },
  ) => Promise<CallToolResult>,
): ToolCallback<T> {
  return (async (args, extra) => {
    const authInfo = (extra as { authInfo?: McpAuth } | undefined)?.authInfo
    if (!authInfo) {
      throw new Error("Authentication required to execute this tool")
    }
    const missing = requiredScopes.filter((scope) => !authInfo.scopes.includes(scope))
    if (missing.length > 0) {
      throw new Error(`Missing required scope(s): ${missing.join(", ")}`)
    }
    return handler(args as z.objectOutputType<T, ZodTypeAny>, { authInfo })
  }) as ToolCallback<T>
}

export const auth0Mcp = { verify, requireScopes }
