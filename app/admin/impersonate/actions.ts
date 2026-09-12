"use server"

import { headers } from "next/headers"
import { auth0, getUserWithClaims } from "@/lib/auth0"
import { searchUsersByEmail, type ManagementUserSummary } from "@/lib/auth0-management"
import {
  userHasImpersonationRole,
  requestSessionTransferToken,
  setPendingRedemptionCookie,
  ImpersonationError,
} from "@/lib/admin/impersonation"
import {
  startImpersonationCibaRequest,
  pollCibaRequest,
  getImpersonationClientCredentials,
} from "@/lib/mcp/ciba"

export type SearchUsersResult =
  | { ok: true; users: ManagementUserSummary[] }
  | { ok: false; error: string }

export type StartImpersonationResult =
  | { ok: true; authReqId: string; expiresInSeconds: number; intervalSeconds: number }
  | { ok: false; error: string }

export type PollImpersonationApprovalResult =
  | { status: "pending" }
  | { status: "approved" }
  | { status: "denied"; reason: string }
  | { status: "error"; error: string }

export type CompleteImpersonationResult =
  | { ok: true; redirectUrl: string }
  | { ok: false; error: string }

// Vercel sets x-forwarded-for to the single real client IP directly (no
// hop-list) — but only as long as nothing sits in front of Vercel; if
// another proxy/CDN is in the path it can overwrite x-forwarded-for, in
// which case x-vercel-forwarded-for (Vercel's own, not overwritable by an
// upstream proxy) is authoritative. x-real-ip is Vercel's third alias for
// the same value. Logging all three so a live Vercel deployment's actual
// header set is visible if this still doesn't resolve the right IP.
async function getAdminClientIp(): Promise<string | null> {
  const h = await headers()
  const candidates = {
    "x-vercel-forwarded-for": h.get("x-vercel-forwarded-for"),
    "x-forwarded-for": h.get("x-forwarded-for"),
    "x-real-ip": h.get("x-real-ip"),
  }
  console.log("[impersonation/actions] client IP candidates:", candidates)
  const raw =
    candidates["x-vercel-forwarded-for"] ?? candidates["x-forwarded-for"] ?? candidates["x-real-ip"]
  return raw?.split(",")[0]?.trim() || null
}

async function requireImpersonationRole() {
  const user = await getUserWithClaims()
  const authorized = userHasImpersonationRole(user)
  console.log("[impersonation/actions] requireImpersonationRole:", {
    sub: user?.sub,
    email: user?.email,
    authorized,
  })
  if (!authorized) {
    throw new Error("Not authorized")
  }
}

export async function searchUsers(email: string): Promise<SearchUsersResult> {
  console.log("[impersonation/actions] searchUsers called:", { email })
  try {
    await requireImpersonationRole()
    const users = await searchUsersByEmail(email)
    console.log("[impersonation/actions] searchUsers result:", {
      email,
      count: users.length,
      userIds: users.map((u) => u.user_id),
    })
    return { ok: true, users }
  } catch (err) {
    console.error("[impersonation/actions] searchUsers failed:", {
      email,
      error: err instanceof Error ? err.message : String(err),
    })
    return { ok: false, error: err instanceof Error ? err.message : "Search failed" }
  }
}

// Kicks off the CIBA push to the target user and returns immediately with
// auth_req_id — the caller (impersonate-search.tsx) polls
// pollImpersonationApproval() client-side so the admin sees live
// "waiting for approval" status instead of a single Server Action blocking
// silently for up to two minutes.
export async function startImpersonation(targetUserId: string): Promise<StartImpersonationResult> {
  console.log("[impersonation/actions] startImpersonation called:", { targetUserId })
  try {
    await requireImpersonationRole()
  } catch (err) {
    console.error("[impersonation/actions] startImpersonation: not authorized", {
      targetUserId,
      error: err instanceof Error ? err.message : String(err),
    })
    return { ok: false, error: err instanceof Error ? err.message : "Not authorized" }
  }

  if (!auth0) {
    console.error("[impersonation/actions] startImpersonation: Auth0 not configured")
    return { ok: false, error: "Auth0 not configured" }
  }
  const session = await auth0.getSession()
  if (!session?.user) {
    return { ok: false, error: "Not signed in" }
  }

  try {
    const cibaRequest = await startImpersonationCibaRequest({
      targetUserSub: targetUserId,
      adminEmail: session.user.email ?? "support agent",
    })
    console.log("[impersonation/actions] CIBA approval requested:", {
      targetUserId,
      authReqId: cibaRequest.auth_req_id,
    })
    return {
      ok: true,
      authReqId: cibaRequest.auth_req_id,
      expiresInSeconds: cibaRequest.expires_in,
      intervalSeconds: cibaRequest.interval,
    }
  } catch (err) {
    console.error("[impersonation/actions] CIBA approval request failed:", {
      targetUserId,
      error: err instanceof Error ? err.message : String(err),
    })
    return {
      ok: false,
      error: err instanceof Error ? err.message : "Failed to request user approval",
    }
  }
}

// Single poll — called on an interval by the client, mirroring the pattern
// push-enrollment-dialog.tsx uses for MFA push enrollment.
export async function pollImpersonationApproval(
  authReqId: string,
): Promise<PollImpersonationApprovalResult> {
  try {
    await requireImpersonationRole()
    const result = await pollCibaRequest(authReqId, getImpersonationClientCredentials())
    return result
  } catch (err) {
    console.error("[impersonation/actions] pollImpersonationApproval failed:", {
      authReqId,
      error: err instanceof Error ? err.message : String(err),
    })
    return { status: "error", error: err instanceof Error ? err.message : "Poll failed" }
  }
}

// Returns the redirect URL rather than calling redirect() itself — this hop
// bounces through Auth0's own domain (logout, then the login/authorize
// dance) and needs cookies to actually be set/cleared along the way, which
// requires a real top-level browser navigation. redirect() from a Server
// Action instead triggers a soft, fetch-based client-side transition for
// same-origin-looking paths like /auth/logout, which can't carry that off —
// confirmed via the network tab showing an _rsc-tagged fetch/redirect chain
// that dead-ends in a CORS error hitting Auth0's /authorize directly. The
// caller must do a hard navigation (window.location.assign) with this URL.
//
// Called only after CIBA approval is confirmed client-side — the admin's ID
// token is fetched fresh right here via a forced refresh rather than at the
// start of the flow, since it's used as actor_token in the exchange below
// and Session Delegation rejects one whose exp has already passed. Grabbing
// it once up front and holding it across the (up to two-minute) CIBA
// approval wait let it go stale by the time it was finally used.
export async function completeImpersonation(
  targetUserId: string,
): Promise<CompleteImpersonationResult> {
  console.log("[impersonation/actions] completeImpersonation called:", { targetUserId })
  try {
    await requireImpersonationRole()
  } catch (err) {
    console.error("[impersonation/actions] completeImpersonation: not authorized", {
      targetUserId,
      error: err instanceof Error ? err.message : String(err),
    })
    return { ok: false, error: err instanceof Error ? err.message : "Not authorized" }
  }

  if (!auth0) {
    console.error("[impersonation/actions] completeImpersonation: Auth0 not configured")
    return { ok: false, error: "Auth0 not configured" }
  }

  try {
    await auth0.getAccessToken({ refresh: true })
  } catch (err) {
    console.error("[impersonation/actions] completeImpersonation: failed to refresh admin session", {
      targetUserId,
      error: err instanceof Error ? err.message : String(err),
    })
    return { ok: false, error: "Could not refresh admin session — please sign out and back in." }
  }

  const session = await auth0.getSession()
  const adminIdToken = session?.tokenSet?.idToken
  console.log("[impersonation/actions] admin session (post-refresh):", {
    adminSub: session?.user?.sub,
    adminEmail: session?.user?.email,
    hasIdToken: Boolean(adminIdToken),
  })
  if (!adminIdToken) {
    console.error("[impersonation/actions] completeImpersonation: no ID token on session")
    return { ok: false, error: "No ID token on current session — sign out and back in." }
  }

  const adminClientIp = await getAdminClientIp()
  console.log("[impersonation/actions] admin client IP:", { adminClientIp })

  let redirectUrl: string
  try {
    const transferToken = await requestSessionTransferToken(targetUserId, adminIdToken, adminClientIp)
    await setPendingRedemptionCookie(transferToken, "/account")
    const appBaseUrl = process.env.APP_BASE_URL || "http://localhost:3000"
    const redeemUrl = `${appBaseUrl}/admin/impersonate/redeem`
    // Session Delegation refuses to redeem a transfer token while the
    // browser already holds an active session under the tenant domain —
    // including the admin's own current session. Front-channel logout
    // first, with returnTo pointing at this static generic redeem page (not
    // the token-bearing /auth/login URL directly — Auth0's OIDC
    // end_session_endpoint exact-matches post_logout_redirect_uri including
    // the query string, so a per-request token there fails allowlist
    // validation every time). The redeem page picks the token back up from
    // a cookie and reinitiates login from there.
    redirectUrl = `/auth/logout?returnTo=${encodeURIComponent(redeemUrl)}`
    console.log("[impersonation/actions] completeImpersonation succeeded:", {
      targetUserId,
      adminSub: session?.user?.sub,
      redeemUrl,
      redirectUrl,
    })
  } catch (err) {
    console.error("[impersonation/actions] requestSessionTransferToken failed:", {
      targetUserId,
      adminSub: session?.user?.sub,
      error: err instanceof Error ? err.message : String(err),
    })
    return {
      ok: false,
      error: err instanceof ImpersonationError ? err.message : "Impersonation failed",
    }
  }

  return { ok: true, redirectUrl }
}
