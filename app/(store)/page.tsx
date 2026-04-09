import Link from "next/link"
import Image from "next/image"
import { ArrowRight } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ProductCard } from "@/components/store/product-card"
import { createClient } from "@/lib/supabase/server"
import type { Product } from "@/lib/types"

async function getFeaturedProducts(): Promise<Product[]> {
  const supabase = await createClient()
  const { data } = await supabase
    .from("products")
    .select("*")
    .eq("is_active", true)
    .order("created_at", { ascending: false })
    .limit(8)
  
  return data || []
}

export default async function HomePage() {
  const products = await getFeaturedProducts()

  return (
    <div className="flex flex-col">
      {/* Hero Section */}
      <section className="relative h-[70vh] min-h-[500px] flex items-center justify-center overflow-hidden">
        <div className="absolute inset-0 bg-gradient-to-b from-secondary/50 to-background" />
        <Image
          src="https://images.unsplash.com/photo-1490481651871-ab68de25d43d?w=1920&q=80"
          alt="Fashion hero"
          fill
          className="object-cover -z-10"
          priority
        />
        <div className="relative z-10 text-center px-4 max-w-3xl mx-auto">
          <h1 className="text-4xl sm:text-5xl lg:text-6xl font-semibold tracking-tight text-foreground mb-6 text-balance">
            Timeless Style, Modern Elegance
          </h1>
          <p className="text-lg sm:text-xl text-muted-foreground mb-8 max-w-xl mx-auto">
            Discover our curated collection of premium fashion essentials designed for the modern individual.
          </p>
          <div className="flex flex-col sm:flex-row gap-4 justify-center">
            <Button asChild size="lg" className="gap-2">
              <Link href="/shop">
                Shop Collection
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
            <Button asChild variant="outline" size="lg">
              <Link href="/agent">Try AI Shopping Agent</Link>
            </Button>
          </div>
        </div>
      </section>

      {/* Categories */}
      <section className="py-16 px-4">
        <div className="container mx-auto">
          <h2 className="text-2xl font-semibold mb-8 text-center">Shop by Category</h2>
          <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
            {[
              { name: "Tops", image: "https://images.unsplash.com/photo-1596755094514-f87e34085b2c?w=400", href: "/shop?category=tops" },
              { name: "Bottoms", image: "https://images.unsplash.com/photo-1541099649105-f69ad21f3246?w=400", href: "/shop?category=bottoms" },
              { name: "Dresses", image: "https://images.unsplash.com/photo-1572804013309-59a88b7e92f1?w=400", href: "/shop?category=dresses" },
              { name: "Outerwear", image: "https://images.unsplash.com/photo-1539533018447-63fcce2678e3?w=400", href: "/shop?category=outerwear" },
              { name: "Accessories", image: "https://images.unsplash.com/photo-1548036328-c9fa89d128fa?w=400", href: "/shop?category=accessories" },
            ].map((category) => (
              <Link
                key={category.name}
                href={category.href}
                className="group relative aspect-[3/4] overflow-hidden bg-muted"
              >
                <Image
                  src={category.image}
                  alt={category.name}
                  fill
                  className="object-cover transition-transform duration-500 group-hover:scale-105"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-foreground/60 to-transparent" />
                <div className="absolute bottom-4 left-4 right-4">
                  <h3 className="text-lg font-medium text-white">{category.name}</h3>
                </div>
              </Link>
            ))}
          </div>
        </div>
      </section>

      {/* Featured Products */}
      <section className="py-16 px-4 bg-secondary/30">
        <div className="container mx-auto">
          <div className="flex items-center justify-between mb-8">
            <h2 className="text-2xl font-semibold">New Arrivals</h2>
            <Button asChild variant="ghost" className="gap-2">
              <Link href="/shop">
                View All
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-4 sm:gap-6">
            {products.map((product) => (
              <ProductCard key={product.id} product={product} />
            ))}
          </div>
        </div>
      </section>

      {/* AI Agent Promo */}
      <section className="py-20 px-4">
        <div className="container mx-auto max-w-4xl text-center">
          <span className="text-sm font-medium text-accent uppercase tracking-wide">New Feature</span>
          <h2 className="text-3xl sm:text-4xl font-semibold mt-4 mb-6 text-balance">
            Shop with Your Personal AI Assistant
          </h2>
          <p className="text-lg text-muted-foreground mb-8 max-w-2xl mx-auto">
            Our AI shopping agent can help you find the perfect outfit, check stock availability, 
            and even place orders on your behalf. Experience the future of shopping.
          </p>
          <Button asChild size="lg">
            <Link href="/agent">Try the AI Agent</Link>
          </Button>
        </div>
      </section>
    </div>
  )
}
