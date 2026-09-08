import { NextRequest, NextResponse } from "next/server"
import { auth0 } from "@/lib/auth0"
import {
  listAuthenticationMethods,
  deleteAuthenticationMethod,
  enrollAuthenticationMethod,
  completePasskeyEnrollment,
  MyAccountApiError,
  type EnrollmentType,
} from "@/lib/auth0-myaccount"

const ALLOWED_TYPES: EnrollmentType[] = ["totp", "passkey", "phone", "password"]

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

export async function GET() {
  const { error } = await requireSession()
  if (error) return error

  try {
    const methods = await listAuthenticationMethods()
    return NextResponse.json({ data: methods })
  } catch (err) {
    const status = err instanceof MyAccountApiError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Unknown error"
    return NextResponse.json({ error: message }, { status })
  }
}

export async function POST(request: NextRequest) {
  const { error } = await requireSession()
  if (error) return error

  let body: {
    type?: string
    name?: string
    authn_response?: unknown
    auth_session?: string
    phone_number?: string
    preferred_authentication_method?: string
  }
  try {
    body = (await request.json()) as typeof body
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 })
  }

  // Passkey completion: authn_response present means the browser finished the
  // WebAuthn ceremony — POST the credential back to Auth0's same endpoint with
  // auth_session so it creates the method atomically.
  if (body.authn_response !== undefined) {
    if (!body.auth_session) {
      return NextResponse.json({ error: "auth_session is required" }, { status: 400 })
    }
    try {
      const data = await completePasskeyEnrollment({
        authSession: body.auth_session,
        authnResponse: body.authn_response,
      })
      return NextResponse.json({ data })
    } catch (err) {
      const status = err instanceof MyAccountApiError && err.status ? err.status : 500
      const message = err instanceof Error ? err.message : "Unknown error"
      return NextResponse.json({ error: message }, { status })
    }
  }

  const type = body.type as EnrollmentType | undefined
  if (!type || !ALLOWED_TYPES.includes(type)) {
    return NextResponse.json(
      { error: `type must be one of: ${ALLOWED_TYPES.join(", ")}` },
      { status: 400 },
    )
  }

  if (type === "phone" && !body.phone_number) {
    return NextResponse.json({ error: "phone_number is required" }, { status: 400 })
  }

  try {
    const data = await enrollAuthenticationMethod({
      type,
      name: body.name,
      ...(type === "phone" && {
        phone_number: body.phone_number,
        preferred_authentication_method:
          body.preferred_authentication_method === "voice" ? "voice" : "sms",
      }),
      // Excludes the user's already-enrolled passkeys from this challenge —
      // without it, re-registering from the same authenticator/platform can
      // silently return the existing credential instead of a new one, which
      // Auth0 can't complete as an enrollment (see the comment on
      // use_exclude_credentials in lib/auth0-myaccount.ts).
      ...(type === "passkey" && { use_exclude_credentials: true }),
    })
    return NextResponse.json({ data })
  } catch (err) {
    const status = err instanceof MyAccountApiError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Unknown error"
    return NextResponse.json({ error: message }, { status })
  }
}

export async function DELETE(request: NextRequest) {
  const { error } = await requireSession()
  if (error) return error

  const id = request.nextUrl.searchParams.get("id")
  if (!id) {
    return NextResponse.json({ error: "Missing id" }, { status: 400 })
  }

  try {
    await deleteAuthenticationMethod(id)
    return new NextResponse(null, { status: 204 })
  } catch (err) {
    const status = err instanceof MyAccountApiError && err.status ? err.status : 500
    const message = err instanceof Error ? err.message : "Unknown error"
    return NextResponse.json({ error: message }, { status })
  }
}
