import { decodeJwt } from "jose"

interface AgentClaims {
  sub?: string
  sub_profile?: string
  client_profile?: string
  act?: { sub?: string; sub_profile?: string; client_id?: string }
  aud?: string | string[]
}

// Debug-only visibility into whether Agents as Principal is actually
// producing the claims it's supposed to at each hop: sub = the shopper,
// act.sub = the agent's own identity, distinct from a token that carries no
// `act` claim at all (a call that didn't go through an agent-linked client).
// Never throws — decoding failures or missing claims just log as such.
export function logAgentClaims(label: string, token: string | undefined | null): void {
  if (!token) {
    console.log(`[agents-as-principal] ${label}: no token`)
    return
  }
  try {
    const claims = decodeJwt(token) as AgentClaims
    console.log(`[agents-as-principal] ${label}`, {
      sub: claims.sub,
      sub_profile: claims.sub_profile ?? "(none)",
      act: claims.act ?? "(no act claim — not an agent-linked call)",
      client_profile: claims.client_profile ?? "(none)",
      aud: claims.aud,
    })
  } catch (err) {
    console.log(`[agents-as-principal] ${label}: failed to decode token`, err)
  }
}
