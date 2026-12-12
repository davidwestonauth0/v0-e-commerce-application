import { ProtectedResourceMetadataBuilder } from "@auth0/auth0-api-js"
import {
  UCP_AUTH0_DOMAIN,
  UCP_RESOURCE_URL,
  UCP_SUPPORTED_SCOPES,
  ucpCorsHeaders,
} from "@/lib/ucp/config"

export async function GET() {
  const metadata = new ProtectedResourceMetadataBuilder(UCP_RESOURCE_URL, [
    `https://${UCP_AUTH0_DOMAIN}/`,
  ])
    .withJwksUri(`https://${UCP_AUTH0_DOMAIN}/.well-known/jwks.json`)
    .withScopesSupported([...UCP_SUPPORTED_SCOPES])
    .build()

  return new Response(JSON.stringify(metadata.toJSON()), {
    headers: {
      ...ucpCorsHeaders,
      "Cache-Control": "public, max-age=3600",
    },
  })
}

export async function OPTIONS() {
  return new Response(null, { status: 200, headers: ucpCorsHeaders })
}
