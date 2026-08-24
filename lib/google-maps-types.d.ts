// Minimal ambient types for the small slice of the Google Maps Places API
// used by components/address-autocomplete-input.tsx. The script is loaded
// dynamically at runtime (never bundled), so these are declaration-only —
// there's no need for the full @types/google.maps package for one widget.
declare namespace google.maps.places {
  interface AutocompleteOptions {
    fields?: string[]
    types?: string[]
    componentRestrictions?: { country: string | string[] }
  }

  interface PlaceResult {
    address_components?: GeocoderAddressComponent[]
  }

  class Autocomplete {
    constructor(inputField: HTMLInputElement, opts?: AutocompleteOptions)
    addListener(eventName: "place_changed", handler: () => void): void
    getPlace(): PlaceResult
  }
}

declare namespace google.maps {
  interface GeocoderAddressComponent {
    long_name: string
    short_name: string
    types: string[]
  }
}

interface Window {
  google?: typeof google
}
