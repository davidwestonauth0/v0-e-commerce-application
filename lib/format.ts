const GBP = new Intl.NumberFormat("en-GB", {
  style: "currency",
  currency: "GBP",
})

export function formatGBP(value: number | string): string {
  const n = typeof value === "string" ? Number(value) : value
  return GBP.format(Number.isFinite(n) ? n : 0)
}
