-- Seed fashion products
INSERT INTO products (name, description, category, subcategory, price, compare_at_price, sku, stock_quantity, images, sizes, colors, tags) VALUES

-- Women's Tops
('Classic White T-Shirt', 'Essential cotton t-shirt with a relaxed fit. Perfect for everyday wear.', 'Women', 'Tops', 29.99, 39.99, 'WOM-TOP-001', 150, ARRAY['https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?w=800'], ARRAY['XS', 'S', 'M', 'L', 'XL'], ARRAY['White', 'Black', 'Gray'], ARRAY['basics', 'essentials', 'cotton']),

('Silk Blouse', 'Elegant silk blouse with a subtle sheen. Features pearl buttons and a relaxed collar.', 'Women', 'Tops', 89.99, NULL, 'WOM-TOP-002', 45, ARRAY['https://images.unsplash.com/photo-1598554747436-c9293d6a588f?w=800'], ARRAY['XS', 'S', 'M', 'L'], ARRAY['Ivory', 'Blush', 'Navy'], ARRAY['elegant', 'office', 'silk']),

('Cashmere Sweater', 'Luxuriously soft cashmere sweater in a timeless design. Perfect for layering.', 'Women', 'Tops', 199.99, 249.99, 'WOM-TOP-003', 30, ARRAY['https://images.unsplash.com/photo-1576566588028-4147f3842f27?w=800'], ARRAY['XS', 'S', 'M', 'L', 'XL'], ARRAY['Cream', 'Camel', 'Black', 'Gray'], ARRAY['luxury', 'cashmere', 'winter']),

('Striped Breton Top', 'Classic French-inspired striped top in soft organic cotton.', 'Women', 'Tops', 49.99, NULL, 'WOM-TOP-004', 80, ARRAY['https://images.unsplash.com/photo-1503342217505-b0a15ec3261c?w=800'], ARRAY['XS', 'S', 'M', 'L'], ARRAY['Navy/White', 'Black/White', 'Red/White'], ARRAY['stripes', 'classic', 'french']),

-- Women's Bottoms
('High-Waisted Jeans', 'Classic high-waisted straight leg jeans in premium denim.', 'Women', 'Bottoms', 79.99, 99.99, 'WOM-BOT-001', 100, ARRAY['https://images.unsplash.com/photo-1541099649105-f69ad21f3246?w=800'], ARRAY['24', '25', '26', '27', '28', '29', '30', '31', '32'], ARRAY['Indigo', 'Light Wash', 'Black'], ARRAY['denim', 'jeans', 'classic']),

('Pleated Midi Skirt', 'Elegant pleated midi skirt that moves beautifully. Perfect for any occasion.', 'Women', 'Bottoms', 69.99, NULL, 'WOM-BOT-002', 60, ARRAY['https://images.unsplash.com/photo-1583496661160-fb5886a0uj07?w=800'], ARRAY['XS', 'S', 'M', 'L', 'XL'], ARRAY['Black', 'Navy', 'Burgundy', 'Forest Green'], ARRAY['elegant', 'office', 'midi']),

('Linen Trousers', 'Relaxed-fit linen trousers perfect for warm weather. Features an elastic waist.', 'Women', 'Bottoms', 89.99, NULL, 'WOM-BOT-003', 55, ARRAY['https://images.unsplash.com/photo-1594938298603-c8148c4dae35?w=800'], ARRAY['XS', 'S', 'M', 'L', 'XL'], ARRAY['White', 'Beige', 'Olive'], ARRAY['linen', 'summer', 'relaxed']),

-- Women's Dresses
('Wrap Dress', 'Flattering wrap dress in a beautiful floral print. Perfect from day to evening.', 'Women', 'Dresses', 119.99, 149.99, 'WOM-DRS-001', 40, ARRAY['https://images.unsplash.com/photo-1595777457583-95e059d581b8?w=800'], ARRAY['XS', 'S', 'M', 'L', 'XL'], ARRAY['Floral Blue', 'Floral Pink', 'Solid Black'], ARRAY['wrap', 'floral', 'versatile']),

('Little Black Dress', 'The perfect LBD. Timeless silhouette with subtle details.', 'Women', 'Dresses', 149.99, NULL, 'WOM-DRS-002', 35, ARRAY['https://images.unsplash.com/photo-1566174053879-31528523f8ae?w=800'], ARRAY['XS', 'S', 'M', 'L'], ARRAY['Black'], ARRAY['lbd', 'classic', 'evening']),

('Maxi Sundress', 'Flowing maxi dress in lightweight fabric. Features adjustable straps.', 'Women', 'Dresses', 79.99, 99.99, 'WOM-DRS-003', 70, ARRAY['https://images.unsplash.com/photo-1572804013309-59a88b7e92f1?w=800'], ARRAY['XS', 'S', 'M', 'L', 'XL'], ARRAY['Terracotta', 'Sage', 'Dusty Rose'], ARRAY['summer', 'maxi', 'casual']),

-- Men's Tops
('Oxford Button-Down Shirt', 'Classic oxford cloth button-down shirt. A wardrobe essential.', 'Men', 'Tops', 69.99, 89.99, 'MEN-TOP-001', 120, ARRAY['https://images.unsplash.com/photo-1602810318383-e386cc2a3ccf?w=800'], ARRAY['S', 'M', 'L', 'XL', 'XXL'], ARRAY['White', 'Light Blue', 'Pink', 'Striped'], ARRAY['oxford', 'classic', 'office']),

('Merino Wool Sweater', 'Fine merino wool sweater with ribbed cuffs and hem. Temperature regulating.', 'Men', 'Tops', 129.99, NULL, 'MEN-TOP-002', 50, ARRAY['https://images.unsplash.com/photo-1638718437430-e7851977d25f?w=800'], ARRAY['S', 'M', 'L', 'XL', 'XXL'], ARRAY['Navy', 'Charcoal', 'Burgundy', 'Forest'], ARRAY['merino', 'wool', 'premium']),

('Linen Short Sleeve Shirt', 'Relaxed linen shirt perfect for warm weather. Features a camp collar.', 'Men', 'Tops', 79.99, NULL, 'MEN-TOP-003', 65, ARRAY['https://images.unsplash.com/photo-1596755094514-f87e34085b2c?w=800'], ARRAY['S', 'M', 'L', 'XL', 'XXL'], ARRAY['White', 'Navy', 'Olive', 'Sand'], ARRAY['linen', 'summer', 'casual']),

('Heavyweight Crew T-Shirt', 'Premium heavyweight cotton t-shirt with a perfect fit.', 'Men', 'Tops', 39.99, NULL, 'MEN-TOP-004', 200, ARRAY['https://images.unsplash.com/photo-1581655353564-df123a1eb820?w=800'], ARRAY['S', 'M', 'L', 'XL', 'XXL'], ARRAY['White', 'Black', 'Navy', 'Heather Gray'], ARRAY['basics', 'cotton', 'heavyweight']),

-- Men's Bottoms
('Slim Fit Chinos', 'Classic slim fit chinos in stretch cotton. Comfortable all day.', 'Men', 'Bottoms', 79.99, 99.99, 'MEN-BOT-001', 90, ARRAY['https://images.unsplash.com/photo-1473966968600-fa801b869a1a?w=800'], ARRAY['28', '30', '32', '34', '36', '38'], ARRAY['Khaki', 'Navy', 'Olive', 'Black'], ARRAY['chinos', 'classic', 'office']),

('Selvedge Denim Jeans', 'Premium Japanese selvedge denim with a straight fit.', 'Men', 'Bottoms', 149.99, 189.99, 'MEN-BOT-002', 40, ARRAY['https://images.unsplash.com/photo-1542272604-787c3835535d?w=800'], ARRAY['28', '30', '32', '34', '36'], ARRAY['Raw Indigo', 'Washed Indigo'], ARRAY['selvedge', 'premium', 'japanese']),

('Drawstring Linen Pants', 'Relaxed linen pants with an elastic drawstring waist.', 'Men', 'Bottoms', 89.99, NULL, 'MEN-BOT-003', 55, ARRAY['https://images.unsplash.com/photo-1624378439575-d8705ad7ae80?w=800'], ARRAY['S', 'M', 'L', 'XL', 'XXL'], ARRAY['White', 'Beige', 'Navy'], ARRAY['linen', 'summer', 'relaxed']),

-- Accessories
('Leather Belt', 'Full-grain leather belt with a classic brass buckle. Made in Italy.', 'Accessories', 'Belts', 79.99, NULL, 'ACC-BLT-001', 80, ARRAY['https://images.unsplash.com/photo-1624222247344-550fb60583dc?w=800'], ARRAY['30', '32', '34', '36', '38', '40'], ARRAY['Brown', 'Black', 'Tan'], ARRAY['leather', 'italian', 'classic']),

('Wool Scarf', 'Soft lambswool scarf in a generous size. Perfect for layering.', 'Accessories', 'Scarves', 59.99, 79.99, 'ACC-SCF-001', 100, ARRAY['https://images.unsplash.com/photo-1520903920243-00d872a2d1c9?w=800'], ARRAY['One Size'], ARRAY['Camel', 'Gray', 'Navy', 'Burgundy', 'Forest Green'], ARRAY['wool', 'winter', 'cozy']),

('Canvas Tote Bag', 'Sturdy canvas tote with leather handles. Spacious interior with pockets.', 'Accessories', 'Bags', 49.99, NULL, 'ACC-BAG-001', 120, ARRAY['https://images.unsplash.com/photo-1544816155-12df9643f363?w=800'], ARRAY['One Size'], ARRAY['Natural', 'Black', 'Navy'], ARRAY['canvas', 'tote', 'everyday']),

('Leather Crossbody Bag', 'Compact leather crossbody with adjustable strap. Perfect for essentials.', 'Accessories', 'Bags', 129.99, 159.99, 'ACC-BAG-002', 45, ARRAY['https://images.unsplash.com/photo-1548036328-c9fa89d128fa?w=800'], ARRAY['One Size'], ARRAY['Black', 'Tan', 'Cognac'], ARRAY['leather', 'crossbody', 'compact']),

('Sunglasses', 'Classic acetate sunglasses with UV protection. Timeless style.', 'Accessories', 'Eyewear', 149.99, NULL, 'ACC-EYE-001', 60, ARRAY['https://images.unsplash.com/photo-1572635196237-14b3f281503f?w=800'], ARRAY['One Size'], ARRAY['Black', 'Tortoise', 'Clear'], ARRAY['sunglasses', 'classic', 'uv']),

-- Shoes
('White Leather Sneakers', 'Clean white leather sneakers with a minimalist design. Comfortable all day.', 'Shoes', 'Sneakers', 139.99, 169.99, 'SHO-SNK-001', 75, ARRAY['https://images.unsplash.com/photo-1549298916-b41d501d3772?w=800'], ARRAY['6', '7', '8', '9', '10', '11', '12'], ARRAY['White', 'White/Navy', 'White/Black'], ARRAY['sneakers', 'minimalist', 'leather']),

('Chelsea Boots', 'Classic Chelsea boots in premium leather. Features elastic side panels.', 'Shoes', 'Boots', 199.99, 249.99, 'SHO-BOT-001', 40, ARRAY['https://images.unsplash.com/photo-1638247025967-b4e38f787b76?w=800'], ARRAY['6', '7', '8', '9', '10', '11', '12'], ARRAY['Black', 'Brown', 'Tan'], ARRAY['chelsea', 'boots', 'premium']),

('Canvas Slip-Ons', 'Casual canvas slip-ons with cushioned insole. Easy on and off.', 'Shoes', 'Casual', 49.99, NULL, 'SHO-CAS-001', 100, ARRAY['https://images.unsplash.com/photo-1525966222134-fcfa99b8ae77?w=800'], ARRAY['6', '7', '8', '9', '10', '11', '12'], ARRAY['Navy', 'Black', 'White', 'Olive'], ARRAY['canvas', 'slip-on', 'casual']),

('Leather Loafers', 'Elegant penny loafers in polished leather. Versatile for any occasion.', 'Shoes', 'Loafers', 179.99, NULL, 'SHO-LOA-001', 35, ARRAY['https://images.unsplash.com/photo-1614252235316-8c857d38b5f4?w=800'], ARRAY['6', '7', '8', '9', '10', '11', '12'], ARRAY['Black', 'Brown', 'Burgundy'], ARRAY['loafers', 'leather', 'elegant'])

ON CONFLICT (sku) DO NOTHING;
