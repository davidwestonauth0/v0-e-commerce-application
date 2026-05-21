import { getUser } from "@/lib/auth0"
import { CheckoutForm } from "@/components/checkout/checkout-form"

export default async function CheckoutPage() {
  const user = await getUser()
  return <CheckoutForm user={user ?? null} />
}
