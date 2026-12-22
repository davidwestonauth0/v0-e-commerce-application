import { Suspense } from "react"
import { ProductCard } from "@/components/store/product-card"
import { RecordBrowsingInterest } from "@/components/store/record-browsing-interest"
import { createClient } from "@/lib/supabase/server"
import type { Product } from "@/lib/types"
import { Skeleton } from "@/components/ui/skeleton"

interface ShopPageProps {
  searchParams: Promise<{ category?: string; search?: string; q?: string }>
}

function getSearchTerms(raw?: string): string[] {
  if (!raw) return []
  return raw
    .trim()
    .replace(/[(),.%*]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
}

async function getProducts(category?: string, search?: string): Promise<Product[]> {
  const supabase = await createClient()

  let query = supabase
    .from("products")
    .select("*")
    .eq("is_active", true)
    .order("created_at", { ascending: false })

  if (category && category !== "new") {
    query = query.eq("category", category)
  }

  for (const term of getSearchTerms(search)) {
    query = query.or(
      `name.ilike.%${term}%,description.ilike.%${term}%,category.ilike.%${term}%`
    )
  }

  const { data } = await query
  return data || []
}

function ProductGridSkeleton() {
  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
      {Array.from({ length: 8 }).map((_, i) => (
        <div key={i} className="space-y-3">
          <Skeleton className="aspect-[3/4] w-full" />
          <Skeleton className="h-3 w-16" />
          <Skeleton className="h-4 w-full" />
          <Skeleton className="h-4 w-20" />
        </div>
      ))}
    </div>
  )
}

async function ProductGrid({ category, search }: { category?: string; search?: string }) {
  const products = await getProducts(category, search)

  if (products.length === 0) {
    return (
      <div className="text-center py-20">
        <p className="text-lg text-muted-foreground">No products found.</p>
        <p className="text-sm text-muted-foreground mt-2">
          Try adjusting your search or browse all categories.
        </p>
      </div>
    )
  }

  return (
    <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
      {products.map((product) => (
        <ProductCard key={product.id} product={product} />
      ))}
    </div>
  )
}

export default async function ShopPage({ searchParams }: ShopPageProps) {
  const params = await searchParams
  const category = params.category
  const search = (params.search ?? params.q)?.trim() || undefined

  const categoryNames: Record<string, string> = {
    tops: "Tops",
    bottoms: "Bottoms",
    dresses: "Dresses",
    outerwear: "Outerwear",
    accessories: "Accessories",
    new: "New Arrivals",
  }

  const title = search
    ? `Search: "${search}"`
    : category
      ? categoryNames[category] || "Shop"
      : "All Products"

  return (
    <div className="container mx-auto px-4 py-8">
      {/* Not fired for a plain "All Products"/search browse — a category is
          the one unambiguous interest signal here; a search term is too
          noisy/user-specific to stamp onto a profile unreviewed. */}
      {category && !search && (
        <RecordBrowsingInterest
          interest={{ type: "category", value: category, label: categoryNames[category] || category }}
        />
      )}
      <div className="mb-8">
        <h1 className="text-3xl font-semibold">{title}</h1>
        <p className="text-muted-foreground mt-2">
          {search
            ? "Showing results for your search"
            : "Browse our collection of premium fashion pieces"}
        </p>
      </div>

      <Suspense fallback={<ProductGridSkeleton />}>
        <ProductGrid category={category} search={search} />
      </Suspense>
    </div>
  )
}
