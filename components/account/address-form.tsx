"use client"

import { useState } from "react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Spinner } from "@/components/ui/spinner"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { AddressAutocompleteInput } from "@/components/address-autocomplete-input"
import type { CheckoutPrefill } from "@/lib/checkout/prefill"

interface AddressFormProps {
  initial: CheckoutPrefill
}

export function AddressForm({ initial }: AddressFormProps) {
  const [formData, setFormData] = useState({
    address_line1: initial.address_line1,
    city: initial.city,
    state: initial.state,
    postal_code: initial.postal_code,
    country: initial.country,
  })
  const [isSaving, setIsSaving] = useState(false)

  function handleChange(field: keyof typeof formData, value: string) {
    setFormData((prev) => ({ ...prev, [field]: value }))
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setIsSaving(true)
    try {
      const res = await fetch("/api/account/address", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(formData),
      })
      const body = (await res.json().catch(() => ({}))) as { redirect_url?: string; error?: string }
      if (!res.ok) {
        throw new Error(body.error || `Could not save address (${res.status})`)
      }
      if (body.redirect_url) {
        window.location.assign(body.redirect_url)
        return
      }
      toast.success("Delivery address updated")
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not save address")
    } finally {
      setIsSaving(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4 bg-card border border-border rounded-lg p-6">
      <Field>
        <FieldLabel>Address</FieldLabel>
        <AddressAutocompleteInput
          required
          value={formData.address_line1}
          onChange={(value) => handleChange("address_line1", value)}
          onAddressSelect={(address) => {
            setFormData((prev) => ({
              ...prev,
              address_line1: address.address_line1,
              city: address.city || prev.city,
              state: address.state || prev.state,
              postal_code: address.postal_code || prev.postal_code,
            }))
          }}
          placeholder="Street address"
        />
      </Field>
      <FieldGroup className="grid grid-cols-2 gap-4">
        <Field>
          <FieldLabel>Town / City</FieldLabel>
          <Input
            required
            value={formData.city}
            onChange={(e) => handleChange("city", e.target.value)}
          />
        </Field>
        <Field>
          <FieldLabel>County (optional)</FieldLabel>
          <Input
            value={formData.state}
            onChange={(e) => handleChange("state", e.target.value)}
          />
        </Field>
      </FieldGroup>
      <FieldGroup className="grid grid-cols-2 gap-4">
        <Field>
          <FieldLabel>Postcode</FieldLabel>
          <Input
            required
            value={formData.postal_code}
            onChange={(e) => handleChange("postal_code", e.target.value.toUpperCase())}
            autoComplete="postal-code"
          />
        </Field>
        <Field>
          <FieldLabel>Country</FieldLabel>
          <Input value={formData.country} disabled readOnly />
        </Field>
      </FieldGroup>

      <Button type="submit" disabled={isSaving} className="w-full">
        {isSaving ? <Spinner className="mr-2" /> : null}
        {isSaving ? "Saving…" : "Save address"}
      </Button>
    </form>
  )
}
