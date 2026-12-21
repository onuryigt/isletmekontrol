-- Üstünlük turu (stok): tedarikçi karnesi uyarısı, girişte fiyat sapması
-- eşiği, sayımda ikinci sayım zorunluluğu ve üretim olay günlüğünü silmeye
-- kapatma.

-- Satın alma ayarları: karne puanı bu eşiğin altına düşünce bildirim (boş: kapalı);
-- stok girişinde son alış fiyatından sapma eşiği (yüzde; boş: kapalı).
ALTER TABLE "purchase_settings" ADD COLUMN "score_alert" INTEGER;
ALTER TABLE "purchase_settings" ADD COLUMN "entry_price_alert" INTEGER DEFAULT 20;
ALTER TABLE "purchase_settings" ADD CONSTRAINT "purchase_settings_score_alert_check" CHECK ("score_alert" IS NULL OR ("score_alert" BETWEEN 1 AND 100));
ALTER TABLE "purchase_settings" ADD CONSTRAINT "purchase_settings_entry_price_alert_check" CHECK ("entry_price_alert" IS NULL OR ("entry_price_alert" BETWEEN 1 AND 500));

-- Stok ayarı: sayım farkı tutarı (kuruş, mutlak) bu eşiği aşan satır ikinci sayım ister (boş: kapalı).
ALTER TABLE "stock_settings" ADD COLUMN "recount_amount" INTEGER;
ALTER TABLE "stock_settings" ADD CONSTRAINT "stock_settings_recount_amount_check" CHECK ("recount_amount" IS NULL OR "recount_amount" > 0);

-- Sayım satırı: ilk sayım ve ikinci sayım izi.
ALTER TABLE "stock_count_lines" ADD COLUMN "first_counted_quantity" DECIMAL(18,4);
ALTER TABLE "stock_count_lines" ADD COLUMN "first_counted_by_name" TEXT;
ALTER TABLE "stock_count_lines" ADD COLUMN "recounted_at" TIMESTAMP(3);
ALTER TABLE "stock_count_lines" ADD COLUMN "recounted_by_name" TEXT;

-- Tedarikçi karnesi uyarısının son durumu: puan eşiğin altına İNDİĞİNDE bir kez bildirilir,
-- eşiğin üstüne çıkınca sıfırlanır.
CREATE TABLE "supplier_score_alerts" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    "score" INTEGER NOT NULL,
    "below" BOOLEAN NOT NULL DEFAULT false,
    "alerted_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_score_alerts_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "supplier_score_alerts_account_id_id_key" ON "supplier_score_alerts"("account_id", "id");
CREATE UNIQUE INDEX "supplier_score_alerts_business_id_supplier_id_key" ON "supplier_score_alerts"("business_id", "supplier_id");
CREATE INDEX "supplier_score_alerts_account_id_idx" ON "supplier_score_alerts"("account_id");
ALTER TABLE "supplier_score_alerts" ADD CONSTRAINT "supplier_score_alerts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "supplier_score_alerts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "supplier_score_alerts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "supplier_score_alerts"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Üretim olay günlüğü silinemez: yalnız iş emri ya da hesap silinince
-- zincirleme (yabancı anahtar eylemiyle, tetikleyici derinliği > 1) gider.
CREATE OR REPLACE FUNCTION production_events_no_delete() RETURNS trigger AS $$
BEGIN
  IF pg_trigger_depth() <= 1 THEN
    RAISE EXCEPTION 'production_work_order_events satırları silinemez' USING ERRCODE = 'P0001';
  END IF;
  RETURN OLD;
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER production_work_order_events_no_delete
  BEFORE DELETE ON "production_work_order_events"
  FOR EACH ROW EXECUTE FUNCTION production_events_no_delete();
