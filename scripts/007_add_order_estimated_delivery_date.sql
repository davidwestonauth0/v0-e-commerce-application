-- Estimated delivery date, chosen by the customer after order placement
-- (e.g. via the AI agent offering a few candidate dates)
ALTER TABLE orders ADD COLUMN IF NOT EXISTS estimated_delivery_date DATE;
