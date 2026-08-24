import "server-only"
import { AsyncLocalStorage } from "node:async_hooks"

// Lets createOrderHighValueAuthorizer's userID resolver (lib/auth0-ai.ts)
// find out who the current request is for, without that authorizer needing
// to be reconstructed per-request/per-user — see the comment on that export
// for why it must be a stable, module-level singleton. @auth0/ai-vercel has
// its own AsyncLocalStorage-based context (setAIContext/getAIContext), but
// getAIContext isn't part of its public API (not in package.json's
// "exports" map), so this is a small equivalent of our own rather than
// reaching into the SDK's internal dist path.
interface AgentRequestContext {
  userSub: string
}

const storage = new AsyncLocalStorage<AgentRequestContext>()

export function runWithAgentRequestContext<T>(ctx: AgentRequestContext, fn: () => T): T {
  return storage.run(ctx, fn)
}

export function getAgentRequestContext(): AgentRequestContext | undefined {
  return storage.getStore()
}
