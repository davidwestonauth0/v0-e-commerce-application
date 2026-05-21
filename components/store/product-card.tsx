"use client"

import Image from "next/image"
import Link from "next/link"
import type { Product } from "@/lib/types"
import { Badge } from "@/components/ui/badge"
import { formatGBP } from "@/lib/format"

interface ProductCardProps {
  product: Product
}

export function ProductCard({ product }: ProductCardProps) {
  const hasDiscount = product.compare_at_price && product.compare_at_price > product.price
  const discountPercent = hasDiscount
    ? Math.round(((product.compare_at_price! - product.price) / product.compare_at_price!) * 100)
    : 0

  return (
    <Link href={`/product/${product.id}`} className="group block">
      <div className="relative aspect-[3/4] overflow-hidden bg-muted">
        <Image
          src={product.images[0] || "/placeholder.svg"}
          alt={product.name}
          fill
          className="object-cover transition-transform duration-500 group-hover:scale-105"
          sizes="(max-width: 640px) 50vw, (max-width: 1024px) 33vw, 25vw"
        />
        {hasDiscount && (
          <Badge className="absolute top-3 left-3 bg-accent text-accent-foreground">
            -{discountPercent}%
          </Badge>
        )}
        {product.stock_quantity < 10 && product.stock_quantity > 0 && (
          <Badge variant="secondary" className="absolute top-3 right-3">
            Low Stock
          </Badge>
        )}
        {product.stock_quantity === 0 && (
          <Badge variant="destructive" className="absolute top-3 right-3">
            Sold Out
          </Badge>
        )}
      </div>
      <div className="mt-3 space-y-1">
        <p className="text-xs text-muted-foreground uppercase tracking-wide">
          {product.category}
        </p>
        <h3 className="font-medium text-foreground leading-tight group-hover:text-accent transition-colors">
          {product.name}
        </h3>
        <div className="flex items-center gap-2">
          <span className="font-semibold text-foreground">
            {formatGBP(product.price)}
          </span>
          {hasDiscount && (
            <span className="text-sm text-muted-foreground line-through">
              {formatGBP(product.compare_at_price!)}
            </span>
          )}
        </div>
        {product.colors.length > 1 && (
          <p className="text-xs text-muted-foreground">
            {product.colors.length} colors available
          </p>
        )}
      </div>
    </Link>
  )
}
