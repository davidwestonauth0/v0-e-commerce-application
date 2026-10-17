import { notFound } from "next/navigation"
import Image from "next/image"
import { createClient } from "@/lib/supabase/server"
import type { Product } from "@/lib/types"
import { AddToCartButton } from "./add-to-cart-button"
import { Badge } from "@/components/ui/badge"
import { formatGBP } from "@/lib/format"
import { RecordBrowsingInterest } from "@/components/store/record-browsing-interest"

interface ProductPageProps {
  params: Promise<{ id: string }>
}

async function getProduct(id: string): Promise<Product | null> {
  const supabase = await createClient()
  const { data } = await supabase
    .from("products")
    .select("*")
    .eq("id", id)
    .single()
  
  return data
}

export default async function ProductPage({ params }: ProductPageProps) {
  const { id } = await params
  const product = await getProduct(id)
  
  if (!product) {
    notFound()
  }
  
  const hasDiscount = product.compare_at_price && product.compare_at_price > product.price
  const discountPercent = hasDiscount
    ? Math.round(((product.compare_at_price! - product.price) / product.compare_at_price!) * 100)
    : 0

  return (
    <div className="container mx-auto px-4 py-8">
      {/* Category-level, not product-level — a product's category is the
          durable, reusable personalization signal (recommend more of this
          category later); the specific product_id a guest viewed once is
          far less useful on its own and is already captured anyway if they
          add it to cart (CartItem carries product_id). */}
      <RecordBrowsingInterest
        interest={{ type: "category", value: product.category, label: product.category }}
      />
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 lg:gap-12">
        {/* Product Images */}
        <div className="space-y-4">
          <div className="relative aspect-[3/4] overflow-hidden bg-muted">
            <Image
              src={product.images[0] || "/placeholder.svg"}
              alt={product.name}
              fill
              className="object-cover"
              priority
            />
            {hasDiscount && (
              <Badge className="absolute top-4 left-4 bg-accent text-accent-foreground">
                -{discountPercent}% OFF
              </Badge>
            )}
          </div>
          {product.images.length > 1 && (
            <div className="grid grid-cols-4 gap-2">
              {product.images.slice(0, 4).map((image, index) => (
                <div key={index} className="relative aspect-square overflow-hidden bg-muted">
                  <Image
                    src={image}
                    alt={`${product.name} ${index + 1}`}
                    fill
                    className="object-cover"
                  />
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Product Info */}
        <div className="space-y-6">
          <div>
            <p className="text-sm text-muted-foreground uppercase tracking-wide mb-2">
              {product.category} {product.subcategory && `/ ${product.subcategory}`}
            </p>
            <h1 className="text-3xl font-semibold mb-4">{product.name}</h1>
            <div className="flex items-center gap-3">
              <span className="text-2xl font-semibold">{formatGBP(product.price)}</span>
              {hasDiscount && (
                <span className="text-lg text-muted-foreground line-through">
                  {formatGBP(product.compare_at_price!)}
                </span>
              )}
            </div>
          </div>

          <p className="text-muted-foreground leading-relaxed">
            {product.description}
          </p>

          {/* Stock Status */}
          <div>
            {product.stock_quantity > 10 ? (
              <span className="text-sm text-green-600">In Stock</span>
            ) : product.stock_quantity > 0 ? (
              <span className="text-sm text-amber-600">Only {product.stock_quantity} left</span>
            ) : (
              <span className="text-sm text-destructive">Out of Stock</span>
            )}
          </div>

          {/* Add to Cart */}
          <AddToCartButton product={product} />

          {/* Product Details */}
          <div className="border-t border-border pt-6 space-y-4">
            <h3 className="font-medium">Product Details</h3>
            <ul className="text-sm text-muted-foreground space-y-2">
              <li>SKU: {product.sku}</li>
              {product.tags.length > 0 && (
                <li className="flex flex-wrap gap-2">
                  {product.tags.map((tag) => (
                    <Badge key={tag} variant="secondary">{tag}</Badge>
                  ))}
                </li>
              )}
            </ul>
          </div>

          {/* Shipping Info */}
          <div className="border-t border-border pt-6 space-y-2 text-sm text-muted-foreground">
            <p>Free UK shipping on orders over £100</p>
            <p>Free returns within 30 days</p>
            <p>Prices include VAT</p>
          </div>
        </div>
      </div>
    </div>
  )
}
