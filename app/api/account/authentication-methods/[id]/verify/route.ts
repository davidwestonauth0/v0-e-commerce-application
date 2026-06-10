import { NextRequest, NextResponse } from "next/server"
import { auth0 } from "@/lib/auth0"
import {
  verifyAuthenticationMethod,
  MyAccountApiError,
  type VerifyBody,
} from "@/lib/auth0-myaccount"

// @simplewebauthn/browser adds publicKey, publicKeyAlgorithm, and
// authenticatorData to response — these are not part of the standard
// AuthenticatorAttestationResponseJSON and cause Auth0's My Account API
// to return 400 "Invalid request payload input". Strip them before forwarding.
function normalizeAuthnResponse(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw
  const cred = raw as Record<string, unknown>
  const resp = cred.response as Record<string, unknown> | undefined
  if (!resp || typeof resp !== "object") return raw
  const cleanResponse: Record<string, unknown> = {
    attestationObject: resp.attestationObject,
    clientDataJSON: resp.clientDataJSON,
  }
  if (Array.isArray(resp.transports)) cleanResponse.transports = resp.transports
  return {
    id: cred.id,
    rawId: cred.rawId,
    response: cleanResponse,
    type: cred.type,
    ...(cred.clientExtensionResults !== undefined
      ? { clientExtensionResults: cred.clientExtensionResults }
      : {}),
    ...(cred.authenticatorAttachment
      ? { authenticatorAttachment: cred.authenticatorAttachment }
      : {}),
  }
}

async function requireSession() {
  if (!auth0) {
    return { error: NextResponse.json({ error: "Auth0 not configured" }, { status: 503 }) }
  }
  const session = await auth0.getSession()
  if (!session?.user) {
    return { error: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) }
  }
  return { session }
}

export async function POST(
  request: NextRequest,
  ctx: { params: Promise<{ id: string }> },
) {
  const { error } = await requireSession()
  if (error) return error

  const { id } = await ctx.params
  if (!id) {
    return NextResponse.json({ error: "Missing id" }, { status: 400 })
  }

  let body: VerifyBody
  try {
    body = (await request.json()) as VerifyBody
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  // Strip non-standard @simplewebauthn fields before forwarding to Auth0.
  if ("authn_response" in body) {
    body = { ...body, authn_response: normalizeAuthnResponse(body.authn_response) }
  }

  try {
    await verifyAuthenticationMethod(id, body)
    return new NextResponse(null, { status: 204 })
  } catch (err) {
    const status = err instanceof MyAccountApiError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Unknown error"
    return NextResponse.json({ error: message }, { status })
  }
}
