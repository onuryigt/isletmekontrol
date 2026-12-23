-- Aynı ürün ve şubenin fiyatı ile kanal (paket servis, platform) fiyatları aynı
-- ana zamanlanabilir: bekleyen fiyatın kapsamına kanal da girer.
DROP INDEX "pos_menu_price_schedules_pending_key";
CREATE UNIQUE INDEX "pos_menu_price_schedules_pending_key" ON "pos_menu_price_schedules"("item_id", "branch_id", "channel", "effective_from") NULLS NOT DISTINCT WHERE "applied_at" IS NULL AND "cancelled_at" IS NULL;
