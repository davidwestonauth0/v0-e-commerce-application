"use client"

import { useState } from "react"
import { Button } from "@/components/ui/button"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useCart } from "@/lib/cart-context"
import type { Product } from "@/lib/types"
import { toast } from "sonner"
import { Minus, Plus, ShoppingBag } from "lucide-react"
import { FieldGroup, Field, FieldLabel } from "@/components/ui/field"

interface AddToCartButtonProps {
  product: Product
}

export function AddToCartButton({ product }: AddToCartButtonProps) {
  const { addItem } = useCart()
  const [selectedSize, setSelectedSize] = useState<string>("")
  const [selectedColor, setSelectedColor] = useState<string>("")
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
        {/* Size Selection */}
        {product.sizes.length > 0 && (
          <Field>
            <FieldLabel>Size</FieldLabel>
            <Select value={selectedSize} onValueChange={setSelectedSize}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Select size" />
              </SelectTrigger>
              <SelectContent>
                {product.sizes.map((size) => (
                  <SelectItem key={size} value={size}>
                    {size}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}

        {/* Color Selection */}
        {product.colors.length > 0 && (
          <Field>
            <FieldLabel>Color</FieldLabel>
            <Select value={selectedColor} onValueChange={setSelectedColor}>
              <SelectTrigger className="w-full">
                <SelectValue placeholder="Select color" />
              </SelectTrigger>
              <SelectContent>
                {product.colors.map((color) => (
                  <SelectItem key={color} value={color}>
                    {color}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}
      </FieldGroup>

      {/* Quantity */}
      <Field>
        <FieldLabel>Quantity</FieldLabel>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="icon"
            onClick={() => setQuantity(Math.max(1, quantity - 1))}
            disabled={quantity <= 1}
          >
            <Minus className="h-4 w-4" />
          </Button>
          <span className="w-12 text-center font-medium">{quantity}</span>
          <Button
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
