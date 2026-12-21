-- Üstünlük turu (menü): tükendi işaretinin kendiliğinden açılması, kategoriye
-- QR/kiosk saat aralığı ve kasanın son çektiği satış paketi.

-- M20: tükendi işareti bu anda kendiliğinden kalkar (boş: elle açılana dek).
ALTER TABLE "pos_stock_outs" ADD COLUMN "reopen_at" TIMESTAMP(3);
CREATE INDEX "pos_stock_outs_reopen_at_idx" ON "pos_stock_outs"("reopen_at") WHERE "reopen_at" IS NOT NULL;

-- M10: kategori QR menüde ve kioskta yalnız bu saatler arasında görünür ("SS:DD", şube saatiyle).
ALTER TABLE "pos_menu_categories" ADD COLUMN "visible_from" VARCHAR(5), ADD COLUMN "visible_to" VARCHAR(5);

-- M15: kasanın son çektiği satış paketinin sürümü ve zamanı (fiyat versiyonu "ulaştı" durumu).
ALTER TABLE "pos_terminals" ADD COLUMN "catalog_version" VARCHAR(40), ADD COLUMN "catalog_fetched_at" TIMESTAMP(3);

-- M20 zamanlayıcısı: RLS hesap bağlamı ister; bu işlev yalnız açılma zamanı
-- gelmiş işareti olan hesapların kimliklerini verir, iş her hesabın kendi bağlamında yapılır.
CREATE FUNCTION pos_stock_out_reopen_account_ids()
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT DISTINCT "account_id" FROM "pos_stock_outs"
    WHERE "reopen_at" IS NOT NULL AND "reopen_at" <= now()
  $$;
REVOKE ALL ON FUNCTION pos_stock_out_reopen_account_ids() FROM PUBLIC;
