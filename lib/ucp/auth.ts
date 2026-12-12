import { createRemoteJWKSet, jwtVerify, type JWTPayload } from "jose"
import { NextResponse } from "next/server"
import {
  UCP_AUDIENCE,
  UCP_AUTH0_DOMAIN,
  UCP_SERVER_URL,
  ucpCorsHeaders,
} from "@/lib/ucp/config"

const ISSUER = `https://${UCP_AUTH0_DOMAIN}/`
const JWKS = createRemoteJWKSet(new URL(`${ISSUER}.well-known/jwks.json`))
const METADATA_URL = `${UCP_SERVER_URL}/.well-known/oauth-protected-resource/ucp`

export interface UcpAccess {
  sub: string
  scopes: string[]
  isGuestM2M: boolean
  rawToken: string
  payload: JWTPayload
}

export async function verifyUcpRequest(
  request: Request,
  requiredScopes: string[] = [],
): Promise<{ ok: true; access: UcpAccess } | { ok: false; response: Response }> {
  if (!UCP_AUDIENCE) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "server_error", message: "UCP_AUDIENCE is not configured." },
        { status: 500, headers: ucpCorsHeaders },
      ),
    }
  }

  const auth = request.headers.get("authorization")
  if (!auth?.startsWith("Bearer ")) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "unauthorized" },
        {
          status: 401,
          headers: {
            ...ucpCorsHeaders,
            "WWW-Authenticate": `Bearer resource_metadata="${METADATA_URL}"`,
          },
        },
      ),
    }
  }

  const rawToken = auth.slice(7).trim()
  try {
    const { payload } = await jwtVerify(rawToken, JWKS, {
      issuer: ISSUER,
      audience: UCP_AUDIENCE,
      algorithms: ["RS256"],
    })

    const scopes =
      typeof payload.scope === "string"
        ? payload.scope.split(" ").filter(Boolean)
        : []

    const missing = requiredScopes.filter((s) => !scopes.includes(s))
    if (missing.length > 0) {
      return {
        ok: false,
        response: NextResponse.json(
          { error: "insufficient_scope", required_scopes: missing },
          {
            status: 403,
            headers: {
              ...ucpCorsHeaders,
              "WWW-Authenticate": `Bearer error="insufficient_scope", scope="${missing.join(" ")}", resource_metadata="${METADATA_URL}"`,
            },
          },
        ),
      }
    }

    return {
      ok: true,
      access: {
        sub: String(payload.sub ?? ""),
        scopes,
        isGuestM2M: payload.gty === "client-credentials",
        rawToken,
        payload,
      },
    }
  } catch {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "invalid_token" },
        {
          status: 401,
          headers: {
            ...ucpCorsHeaders,
            "WWW-Authenticate": `Bearer error="invalid_token", resource_metadata="${METADATA_URL}"`,
          },
        },
      ),
    }
  }
}
