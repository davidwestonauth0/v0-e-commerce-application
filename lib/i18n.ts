export const SUPPORTED_LOCALES = [
  { code: "en", label: "English" },
  { code: "de", label: "Deutsch" },
  { code: "fr", label: "Français" },
  { code: "es", label: "Español" },
] as const

export type LocaleCode = (typeof SUPPORTED_LOCALES)[number]["code"]

export const LOCALE_COOKIE = "NEXT_LOCALE"

export function isSupportedLocale(value: string | undefined | null): value is LocaleCode {
  return SUPPORTED_LOCALES.some((locale) => locale.code === value)
}

// Picks the first supported locale from an Accept-Language header
// (e.g. "de-DE,de;q=0.9,en;q=0.8"), falling back to "en".
export function resolveLocaleFromAcceptLanguage(header: string | null): LocaleCode {
  if (!header) return "en"

  const tags = header
    .split(",")
    .map((part) => part.split(";")[0].trim().toLowerCase())
    .map((tag) => tag.split("-")[0])

  for (const tag of tags) {
    if (isSupportedLocale(tag)) return tag
  }

  return "en"
}
