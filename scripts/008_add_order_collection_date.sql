-- Customer-chosen collection date, set at checkout for collect_in_store
-- orders (shipping_method). Distinct from estimated_delivery_date, which is
-- an approximate date the AI agent sets post-checkout for shipped orders —
-- the two columns represent different things and can coexist without one
-- overwriting the other's meaning.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS collection_date DATE;
