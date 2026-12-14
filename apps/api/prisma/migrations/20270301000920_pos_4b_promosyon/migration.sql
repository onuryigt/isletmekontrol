-- POS-4b: promosyonda elle seçim ve kupon, kullanım sınırı, kampanya
-- koşulları (n birincil → m ikincil), gün başına saat programı; adisyonda
-- seçili promosyonlar. Kullanım sayacı ödenmiş adisyonların promosyon
-- notlarından okunur (jsonb içerme sorgusu için GIN indeksi).

ALTER TABLE "pos_promotions" ADD COLUMN     "apply_mode" TEXT NOT NULL DEFAULT 'AUTO',
ADD COLUMN     "coupon_code" TEXT,
ADD COLUMN     "usage_limit" INTEGER,
ADD COLUMN     "conditions" JSONB,
ADD COLUMN     "schedule" JSONB;

ALTER TABLE "pos_tickets" ADD COLUMN     "selected_promo_ids" UUID[] DEFAULT ARRAY[]::UUID[];

-- Kupon kodu işletmede büyük/küçük harf duyarsız tekil (arşivdekiler hariç).
CREATE UNIQUE INDEX "pos_promotions_business_coupon_key" ON "pos_promotions"("business_id", lower("coupon_code")) WHERE "coupon_code" IS NOT NULL AND "archived_at" IS NULL;

-- Kullanım sayacı: promo_notes @> '[{"promotionId": …, "applied": true}]'.
CREATE INDEX "pos_tickets_promo_notes_idx" ON "pos_tickets" USING GIN ("promo_notes" jsonb_path_ops);
