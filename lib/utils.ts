import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

// Avoids floating-point remainders (e.g. 111.78999999999999) in computed
// order totals — apply to any value built from multiplying/summing prices.
export function roundCurrency(value: number): number {
  return Math.round(value * 100) / 100
}

// Estimated delivery date for shipped orders — today + N business days
// (skipping Sat/Sun), matching the "5-7 business days" copy this app has
// always shown on the confirmation page, just as a real stored date now
// instead of only a hardcoded string. Not customer-chosen — real carriers
// don't let you pick your delivery day, only an estimate is offered.
export function estimatedDeliveryDate(businessDays = 5): string {
  const date = new Date()
  let remaining = businessDays
  while (remaining > 0) {
    date.setDate(date.getDate() + 1)
    const day = date.getDay()
    if (day !== 0 && day !== 6) remaining--
  }
  return date.toISOString().slice(0, 10)
}
