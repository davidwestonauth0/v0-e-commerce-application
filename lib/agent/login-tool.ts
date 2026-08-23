import { tool, type Tool } from "ai"
import { z } from "zod"

// Pure pass-through signal, same pattern as offer_account_creation
// (lib/agent/guest-tools.ts) — its only purpose is a structured tool-output
// the frontend can key off to render a "Sign in to continue" button that
// does a real top-level redirect through app/api/auth/agent/mcp-bridge/start.
// Used when a signed-in shopper's silent bridge attempt (the hidden iframe
// AgentDialog fires on open) hasn't produced a usable token yet.
export function createInitiateAgentLoginTool(returnTo: string): Tool {
  return tool({
    description:
      "Ask the signed-in shopper to complete a one-time sign-in step before any product " +
      "search or order tools can be used. Call this immediately if you're told the agent " +
      "isn't bridged yet — don't attempt to answer the shopper's question first.",
    inputSchema: z.object({}),
    execute: async () => ({
      redirect_url: `/api/auth/agent/mcp-bridge/start?mode=redirect&return_to=${encodeURIComponent(returnTo)}`,
    }),
  })
}
