-- menu2: fiyat versiyonu kaleminin kapsamına kanal da girer. Aynı taslakta
-- aynı ürün ve şube için hem şube fiyatı hem paket servis (kanal) fiyatı
-- birlikte bulunabilir.
DROP INDEX "pos_price_version_items_scope_key";
CREATE UNIQUE INDEX "pos_price_version_items_scope_key" ON "pos_price_version_items"("version_id", "item_id", "branch_id", "channel") NULLS NOT DISTINCT;
