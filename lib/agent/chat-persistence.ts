"use client"

import type { UIMessage } from "ai"

// All three guest sign-in options (passkey login, passkey signup, email OTP,
// and the plain Auth0 redirect) end in a full top-level navigation to
// establish the session cookie — even the "chat-native" ones, via
// bridgeRefreshTokenToSessionUrl. useChat's state is otherwise pure
// in-memory React state, so without this it's gone by the time the shopper
// lands back. Single-use: written right before a redirect, consumed and
// cleared on the next mount — this is a resume mechanism, not a durable
// chat history.
const STORAGE_KEY = "maison_agent_chat"

interface PersistedAgentChat {
  id: string
  messages: UIMessage[]
}

export function persistAgentChatBeforeRedirect(id: string, messages: UIMessage[]): void {
  try {
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify({ id, messages }))
  } catch {
    // Storage unavailable/full — resume just won't work; not worth failing
    // the sign-in redirect over.
  }
}

export function consumePersistedAgentChat(): PersistedAgentChat | null {
  try {
    const raw = sessionStorage.getItem(STORAGE_KEY)
    if (!raw) return null
    sessionStorage.removeItem(STORAGE_KEY)
    const parsed = JSON.parse(raw) as PersistedAgentChat
    if (!parsed.id || !Array.isArray(parsed.messages)) return null
    return parsed
  } catch {
    return null
  }
}
