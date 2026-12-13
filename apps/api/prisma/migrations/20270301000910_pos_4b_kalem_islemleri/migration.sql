-- POS-4b: kalem işlemleri — ikram maliyeti, indirim türü ekleri, satış ekranı
-- zayisinin stok zayi kaydına bağı, fiyat artırma yetkisi, ortak zayi nedenleri.

-- İkram edilen adedin reçete maliyeti (kuruş; boş: reçete yok).
ALTER TABLE "pos_ticket_lines" ADD COLUMN "treat_cost" INTEGER;

-- İndirim türü: en çok tutar, açıklama zorunluluğu, rol kısıtı, etkin/pasif.
ALTER TABLE "pos_discounts" ADD COLUMN "max_amount" INTEGER,
ADD COLUMN "note_required" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "role_ids" UUID[] DEFAULT ARRAY[]::UUID[],
ADD COLUMN "active" BOOLEAN NOT NULL DEFAULT true;

-- Satış ekranı zayisi: adisyon ve satış kaydı bağı.
ALTER TABLE "stock_wastes" ADD COLUMN "pos_ticket_id" UUID,
ADD COLUMN "pos_ticket_number" INTEGER,
ADD COLUMN "sale_id" UUID;
CREATE INDEX "stock_wastes_sale_id_idx" ON "stock_wastes"("sale_id");

-- Fiyat artırma ayrı yetki: fiyat değiştirme yetkisi olan rollere (aynı kapsamla) verilir; davranış korunur.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), rp."account_id", rp."role_id", 'POS_PRICE_INCREASE', rp."scope"
FROM "role_permissions" rp
WHERE rp."permission" = 'POS_PRICE_OVERRIDE'
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;

-- Zayi nedeni tek liste (stok): işletmenin satış ekranında tanımladığı zayi sebepleri stok
-- zayi nedenlerine taşınır (aynı adlı varsa atlanır) ve satış ekranı listesinde arşivlenir.
ALTER TABLE "stock_waste_reasons" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "pos_reasons" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "stock_waste_reasons" ("id", "account_id", "business_id", "name", "sort_order", "created_at", "updated_at")
SELECT gen_random_uuid(), pr."account_id", pr."business_id", pr."name",
       1000 + pr."sort_order", now(), now()
FROM "pos_reasons" pr
WHERE pr."kind" = 'WASTE' AND pr."archived_at" IS NULL
  AND NOT EXISTS (
    SELECT 1 FROM "stock_waste_reasons" s
    WHERE s."business_id" = pr."business_id" AND lower(s."name") = lower(pr."name")
  );
UPDATE "pos_reasons" SET "archived_at" = now() WHERE "kind" = 'WASTE' AND "archived_at" IS NULL;
ALTER TABLE "pos_reasons" FORCE ROW LEVEL SECURITY;
ALTER TABLE "stock_waste_reasons" FORCE ROW LEVEL SECURITY;
