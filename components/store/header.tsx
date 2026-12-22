"use client"

import Link from "next/link"
import { ShoppingBag, User, Menu, Search, X, ShieldCheck, LogOut } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Sheet, SheetContent, SheetTrigger, SheetTitle } from "@/components/ui/sheet"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useCart } from "@/lib/cart-context"
import { useState } from "react"
import { useRouter } from "next/navigation"
import { LanguagePicker } from "@/components/store/language-picker"
import type { LocaleCode } from "@/lib/i18n"
import { withAnonTransferToken } from "@/lib/anon-session-client"

interface HeaderProps {
  user?: {
    name?: string | null
    email?: string | null
  } | null
  initialLocale: LocaleCode
  isImpersonationAdmin?: boolean
}

const categories = [
  { name: "New Arrivals", href: "/shop?category=new" },
  { name: "Tops", href: "/shop?category=tops" },
  { name: "Bottoms", href: "/shop?category=bottoms" },
  { name: "Dresses", href: "/shop?category=dresses" },
  { name: "Outerwear", href: "/shop?category=outerwear" },
  { name: "Accessories", href: "/shop?category=accessories" },
]

export function Header({ user, initialLocale, isImpersonationAdmin }: HeaderProps) {
  const { itemCount } = useCart()
  const [searchOpen, setSearchOpen] = useState(false)
  const [searchQuery, setSearchQuery] = useState("")
  const router = useRouter()

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault()
    const trimmed = searchQuery.trim()
    if (trimmed) {
      router.push(`/shop?search=${encodeURIComponent(trimmed)}`)
      setSearchOpen(false)
      setSearchQuery("")
    }
  }

  // Plain navigation (not router.push) is required — see the comment on the
  // <a> below — but that means nothing runs between the click and Auth0's
  // middleware taking over, so the guest's anon_transfer_token (only this
  // browser's localStorage has it) has to be attached here before the
  // browser actually navigates. Same pattern as checkout-form.tsx's
  // redirectToSignIn.
  async function handleSignInClick(e: React.MouseEvent) {
    e.preventDefault()
    window.location.assign(await withAnonTransferToken("/auth/login"))
  }

  return (
    <header className="sticky top-0 z-50 w-full border-b border-border bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/60">
      <div className="container mx-auto px-4">
        {/* Top bar */}
        <div className="flex h-16 items-center justify-between gap-4">
          {/* Mobile menu */}
          <Sheet>
            <SheetTrigger asChild className="lg:hidden">
              <Button variant="ghost" size="icon">
                <Menu className="h-5 w-5" />
                <span className="sr-only">Toggle menu</span>
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-80">
              <SheetTitle className="sr-only">Navigation Menu</SheetTitle>
              <nav className="flex flex-col gap-4 mt-8">
                {categories.map((category) => (
                  <Link
                    key={category.name}
                    href={category.href}
                    className="text-lg font-medium text-foreground hover:text-accent transition-colors"
                  >
                    {category.name}
                  </Link>
                ))}
                <div className="mt-4">
                  <LanguagePicker initialLocale={initialLocale} />
                </div>
              </nav>
            </SheetContent>
          </Sheet>

          {/* Logo */}
          <Link href="/" className="flex items-center gap-2">
            <span className="text-xl font-semibold tracking-tight">MAISON</span>
          </Link>

          {/* Desktop navigation */}
          <nav className="hidden lg:flex items-center gap-8">
            {categories.map((category) => (
              <Link
                key={category.name}
                href={category.href}
                className="text-sm font-medium text-muted-foreground hover:text-foreground transition-colors"
              >
                {category.name}
              </Link>
            ))}
          </nav>

          {/* Actions */}
          <div className="flex items-center gap-2">
            {/* Language */}
            <div className="hidden sm:block">
              <LanguagePicker initialLocale={initialLocale} />
            </div>

            {/* Search */}
            {searchOpen ? (
              <form onSubmit={handleSearch} role="search" className="flex items-center gap-1">
                <Input
                  type="search"
                  name="search"
                  aria-label="Search products"
                  placeholder="Search products..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-40 sm:w-64"
                  autoFocus
                />
                <Button type="submit" variant="ghost" size="icon" aria-label="Submit search">
                  <Search className="h-4 w-4" />
                  <span className="sr-only">Submit search</span>
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label="Close search"
                  onClick={() => setSearchOpen(false)}
                >
                  <X className="h-5 w-5" />
                  <span className="sr-only">Close search</span>
                </Button>
              </form>
            ) : (
              <Button variant="ghost" size="icon" onClick={() => setSearchOpen(true)}>
                <Search className="h-5 w-5" />
                <span className="sr-only">Search</span>
              </Button>
            )}

            {/* Support-agent admin link — only rendered when the roles claim
                on the session's ID token includes IMPERSONATION_ROLE */}
            {isImpersonationAdmin && (
              <Link href="/admin/impersonate">
                <Button variant="ghost" size="icon" title="Impersonate a user">
                  <ShieldCheck className="h-5 w-5" />
                  <span className="sr-only">Impersonate a user</span>
                </Button>
              </Link>
            )}

            {/* Account */}
            {user ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon">
                    <User className="h-5 w-5" />
                    <span className="sr-only">Account</span>
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem asChild>
                    <Link href="/account">
                      <User className="h-4 w-4" />
                      My Account
                    </Link>
                  </DropdownMenuItem>
                  <DropdownMenuItem asChild>
                    {/* Plain <a> — /auth/logout is handled by Auth0 middleware
                        which returns a redirect; <Link> would soft-fetch the
                        RSC payload and the redirect would be swallowed (same
                        constraint as the /auth/login link below). */}
                    <a href="/auth/logout">
                      <LogOut className="h-4 w-4" />
                      Log out
                    </a>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : (
              // Plain <a> — /auth/login is handled by Auth0 middleware which
              // returns a redirect; <Link> would soft-fetch the RSC payload
              // and the redirect would be swallowed. onClick intercepts to
              // attach anon_transfer_token first; href stays as a fallback.
              <a href="/auth/login" onClick={handleSignInClick}>
                <Button variant="ghost" size="sm" className="hidden sm:flex">
                  Sign In
                </Button>
                <Button variant="ghost" size="icon" className="sm:hidden">
                  <User className="h-5 w-5" />
                </Button>
              </a>
            )}

            {/* Cart */}
            <Link href="/cart">
              <Button variant="ghost" size="icon" className="relative">
                <ShoppingBag className="h-5 w-5" />
                {itemCount > 0 && (
                  <span className="absolute -top-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-accent text-accent-foreground text-xs font-medium">
                    {itemCount}
                  </span>
                )}
                <span className="sr-only">Cart ({itemCount} items)</span>
              </Button>
            </Link>
          </div>
        </div>
      </div>
    </header>
  )
}
