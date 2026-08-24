"use client"

import { useEffect, useRef } from "react"
import { Input } from "@/components/ui/input"

export interface AutocompletedAddress {
  address_line1: string
  city: string
  state: string
  postal_code: string
}

interface AddressAutocompleteInputProps {
  value: string
  onChange: (value: string) => void
  onAddressSelect: (address: AutocompletedAddress) => void
  placeholder?: string
  required?: boolean
}

// Loaded once and cached on the module — both the checkout form and the
// account address form can mount this component without racing to inject
// the script twice.
let mapsScriptPromise: Promise<void> | null = null

// `loading=async` + plain script.onload doesn't reliably guarantee
// google.maps.places is populated by the time onload fires — the async
// bootstrap can defer sub-library attachment past that event. Google's
// documented fix is the `callback` query param, which only fires once
// google.maps and every library named in `libraries` are actually ready.
function loadGoogleMapsScript(apiKey: string): Promise<void> {
  if (window.google?.maps?.places) return Promise.resolve()
  if (mapsScriptPromise) return mapsScriptPromise
  mapsScriptPromise = new Promise((resolve, reject) => {
    const callbackName = "__addressAutocompleteMapsLoaded"
    ;(window as unknown as Record<string, () => void>)[callbackName] = () => resolve()
    const script = document.createElement("script")
    script.src = `https://maps.googleapis.com/maps/api/js?key=${apiKey}&libraries=places&callback=${callbackName}`
    script.async = true
    script.onerror = () => reject(new Error("Failed to load Google Maps script"))
    document.head.appendChild(script)
  })
  return mapsScriptPromise
}

function component(
  components: google.maps.GeocoderAddressComponent[] | undefined,
  type: string,
): string {
  return components?.find((c) => c.types.includes(type))?.long_name ?? ""
}

// UK addresses commonly carry the town under `postal_town` rather than
// `locality` — fall back to locality for the rare place that only has that.
function extractCity(components: google.maps.GeocoderAddressComponent[]): string {
  return component(components, "postal_town") || component(components, "locality")
}

/**
 * Drop-in replacement for the plain address-line-1 <Input> that adds Google
 * Places autocomplete. Selecting a suggestion fills in city/county/postcode
 * via onAddressSelect — the caller still owns all form state.
 */
export function AddressAutocompleteInput({
  value,
  onChange,
  onAddressSelect,
  placeholder,
  required,
}: AddressAutocompleteInputProps) {
  const inputRef = useRef<HTMLInputElement>(null)
  const autocompleteRef = useRef<google.maps.places.Autocomplete | null>(null)
  const onAddressSelectRef = useRef(onAddressSelect)
  onAddressSelectRef.current = onAddressSelect

  useEffect(() => {
    const apiKey = process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY
    if (!apiKey) {
      console.warn(
        "[address-autocomplete] NEXT_PUBLIC_GOOGLE_MAPS_API_KEY is not set — falling back to plain text input.",
      )
      return
    }
    if (!inputRef.current || autocompleteRef.current) return

    let cancelled = false
    loadGoogleMapsScript(apiKey)
      .then(() => {
        if (cancelled || !inputRef.current || autocompleteRef.current || !window.google) return
        const autocomplete = new window.google.maps.places.Autocomplete(inputRef.current, {
          fields: ["address_components"],
          types: ["address"],
          componentRestrictions: { country: "gb" },
        })
        autocomplete.addListener("place_changed", () => {
          const components = autocomplete.getPlace().address_components
          if (!components) return
          const streetNumber = component(components, "street_number")
          const route = component(components, "route")
          onAddressSelectRef.current({
            address_line1: [streetNumber, route].filter(Boolean).join(" "),
            city: extractCity(components),
            state: component(components, "administrative_area_level_2"),
            postal_code: component(components, "postal_code"),
          })
        })
        autocompleteRef.current = autocomplete
      })
      .catch((err) => {
        console.error("[address-autocomplete] failed to load Google Maps:", err)
      })

    return () => {
      cancelled = true
    }
  }, [])

  return (
    <Input
      ref={inputRef}
      required={required}
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      autoComplete="off"
    />
  )
}
