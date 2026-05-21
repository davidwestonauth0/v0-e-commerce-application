import "server-only"
import { Auth0AI, getAccessTokenFromTokenVault } from "@auth0/ai-vercel"

import { auth0 } from "@/lib/auth0"

async function getRefreshToken(): Promise<string | undefined> {
  if (!auth0) return undefined
  const session = await auth0.getSession()
  return session?.tokenSet?.refreshToken
}

const auth0AI = new Auth0AI()

export const withCalendar = auth0AI.withTokenVault({
  connection: "google-oauth2",
  scopes: ["openid", "https://www.googleapis.com/auth/calendar.events"],
  refreshToken: getRefreshToken,
})

export const getGoogleAccessToken = async () => getAccessTokenFromTokenVault()
