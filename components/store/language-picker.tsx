"use client"

import { useState } from "react"
import { Globe } from "lucide-react"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { LOCALE_COOKIE, SUPPORTED_LOCALES, type LocaleCode } from "@/lib/i18n"

interface LanguagePickerProps {
  initialLocale: LocaleCode
}

export function LanguagePicker({ initialLocale }: LanguagePickerProps) {
  const [locale, setLocale] = useState<LocaleCode>(initialLocale)

  const handleChange = (value: string) => {
    const code = value as LocaleCode
    setLocale(code)
    document.cookie = `${LOCALE_COOKIE}=${code}; path=/; max-age=31536000`
  }

  return (
    <Select value={locale} onValueChange={handleChange}>
      <SelectTrigger size="sm" className="w-auto gap-1 border-none shadow-none" aria-label="Language">
        <Globe className="h-4 w-4" />
        <SelectValue />
      </SelectTrigger>
      <SelectContent align="end">
        {SUPPORTED_LOCALES.map((option) => (
          <SelectItem key={option.code} value={option.code}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
