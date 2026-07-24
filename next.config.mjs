/** @type {import('next').NextConfig} */
const nextConfig = {
  typescript: {
    ignoreBuildErrors: true,
  },
  images: {
    unoptimized: true,
  },
  env: {
    // Not secret (a resource identifier, not a credential) — exposed under
    // its existing server-side name so lib/anon-session-client.ts can send
    // it as the audience on /anonymous/token without a NEXT_PUBLIC_ variant.
    // Mirrors the same fallback lib/auth0.ts uses for its ORDERS_AUDIENCE export.
    ORDERS_AUDIENCE: process.env.ORDERS_AUDIENCE || process.env.AUTH0_AUDIENCE || "",
  },
}

export default nextConfig
