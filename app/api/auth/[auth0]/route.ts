import { auth0 } from "@/lib/auth0"
import { NextResponse } from "next/server"

export const GET = auth0 
  ? auth0.handleAuth() 
  : () => NextResponse.json(
      { error: "Auth0 not configured. Please set AUTH0_ISSUER_BASE_URL, AUTH0_CLIENT_ID, and AUTH0_CLIENT_SECRET." },
      { status: 503 }
    )
