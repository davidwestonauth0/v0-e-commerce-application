import { UcpDemoClient } from "@/components/ucp/ucp-demo-client"

export const dynamic = "force-dynamic"

export default async function UcpDemoPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>
}) {
  const { error } = await searchParams
  const googleClientId = process.env.NEXT_PUBLIC_UCP_DEMO_GOOGLE_CLIENT_ID || ""

  return <UcpDemoClient googleClientId={googleClientId} initialError={error} />
}
