import { NextResponse } from "next/server"
import { createClient } from "@/lib/supabase/server"

function getSearchTerms(raw: string | null): string[] {
  if (!raw) return []
  return raw
    .trim()
    .replace(/[(),.%*]/g, " ")
    .split(/\s+/)
    .filter(Boolean)
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url)
  const category = searchParams.get("category")
  const search = searchParams.get("search") ?? searchParams.get("q")
  const limit = searchParams.get("limit")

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

  if (limit) {
    const parsedLimit = Number.parseInt(limit, 10)
    if (Number.isFinite(parsedLimit) && parsedLimit > 0) {
      query = query.limit(parsedLimit)
    }
  }

  const { data, error } = await query

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 })
  }

  return NextResponse.json({ data })
}
