-- Ürünün kasada satıldığı saat aralığı ve günler: {"from":"07:00","to":"11:00","days":[1,2]}. Boş: her zaman.
ALTER TABLE "pos_menu_items" ADD COLUMN "sale_window" JSONB;
