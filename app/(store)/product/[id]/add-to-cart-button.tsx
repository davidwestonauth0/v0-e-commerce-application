"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { useCart } from "@/lib/cart-context"
import type { Product } from "@/lib/types"
import { toast } from "sonner"
import { Minus, Plus, ShoppingBag } from "lucide-react"
import { FieldGroup, Field, FieldLabel } from "@/components/ui/field"
import { cn } from "@/lib/utils"

interface AddToCartButtonProps {
  product: Product
}

export function AddToCartButton({ product }: AddToCartButtonProps) {
  const { addItem } = useCart()
  const [selectedSize, setSelectedSize] = useState<string>(
    product.sizes.length === 1 ? product.sizes[0] : "",
  )
  const [selectedColor, setSelectedColor] = useState<string>(
    product.colors.length === 1 ? product.colors[0] : "",
  )
  const [quantity, setQuantity] = useState(1)

  const handleAddToCart = () => {
    if (product.sizes.length > 0 && !selectedSize) {
      toast.error("Please select a size")
      return
    }
    if (product.colors.length > 0 && !selectedColor) {
      toast.error("Please select a color")
      return
    }

    addItem({
      product_id: product.id,
      product_name: product.name,
      product_sku: product.sku,
      product_image: product.images[0] || "",
      quantity,
      size: selectedSize || null,
      color: selectedColor || null,
      unit_price: product.price,
    })

    toast.success(`${product.name} added to cart`)
  }

  const isOutOfStock = product.stock_quantity === 0

  return (
    <div className="space-y-4">
      <FieldGroup className="gap-4">
        {/* Size Selection — always visible in DOM */}
        {product.sizes.length > 0 && (
          <Field>
            <FieldLabel>
              Size{selectedSize ? `: ${selectedSize}` : ""}
            </FieldLabel>
            <div role="radiogroup" aria-label="Size" className="flex flex-wrap gap-2">
              {product.sizes.map((size) => {
                const isSelected = selectedSize === size
                return (
                  <button
                    key={size}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() => setSelectedSize(size)}
                    className={cn(
                      "min-w-11 px-3 py-2 rounded-md border text-sm font-medium transition-colors",
                      isSelected
                        ? "border-foreground bg-foreground text-background"
                        : "border-border bg-background text-foreground hover:bg-muted",
                    )}
                  >
                    {size}
                  </button>
                )
              })}
            </div>
          </Field>
        )}

        {/* Color Selection — always visible in DOM */}
        {product.colors.length > 0 && (
          <Field>
            <FieldLabel>
              Color{selectedColor ? `: ${selectedColor}` : ""}
            </FieldLabel>
            <div role="radiogroup" aria-label="Color" className="flex flex-wrap gap-2">
              {product.colors.map((color) => {
                const isSelected = selectedColor === color
                return (
                  <button
                    key={color}
                    type="button"
                    role="radio"
                    aria-checked={isSelected}
                    onClick={() => setSelectedColor(color)}
                    className={cn(
                      "px-3 py-2 rounded-md border text-sm font-medium transition-colors",
                      isSelected
                        ? "border-foreground bg-foreground text-background"
                        : "border-border bg-background text-foreground hover:bg-muted",
                    )}
                  >
                    {color}
                  </button>
                )
              })}
            </div>
          </Field>
        )}
      </FieldGroup>

      {/* Quantity */}
      <Field>
        <FieldLabel>Quantity</FieldLabel>
        <div className="flex items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => setQuantity(Math.max(1, quantity - 1))}
            disabled={quantity <= 1}
          >
            <Minus className="h-4 w-4" />
          </Button>
          <span className="w-12 text-center font-medium">{quantity}</span>
          <Button
            type="button"
            variant="outline"
            size="icon"
            onClick={() => setQuantity(Math.min(product.stock_quantity, quantity + 1))}
            disabled={quantity >= product.stock_quantity}
          >
            <Plus className="h-4 w-4" />
          </Button>
        </div>
      </Field>

      {/* Add to Cart Button */}
      <Button
        type="button"
        size="lg"
        className="w-full gap-2"
        onClick={handleAddToCart}
        disabled={isOutOfStock}
      >
        <ShoppingBag className="h-5 w-5" />
        {isOutOfStock ? "Out of Stock" : "Add to Cart"}
      </Button>
    </div>
  )
}
