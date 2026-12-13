-- 38. aşama (P36): hedef türleri. Hedef planı genel, ürün, kategori ya da
-- ödeme tipi kapsamında ölçülür; serbest tarih aralığı alabilir.
ALTER TABLE "bonus_plans"
  ADD COLUMN "target_scope" TEXT NOT NULL DEFAULT 'ALL',
  ADD COLUMN "category_match" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "payment_methods" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "starts_on" DATE,
  ADD COLUMN "ends_on" DATE;

ALTER TABLE "bonus_plans"
  ADD CONSTRAINT "bonus_plans_target_scope_check" CHECK ("target_scope" IN ('ALL', 'PRODUCT', 'CATEGORY', 'PAYMENT')),
  ADD CONSTRAINT "bonus_plans_range_check" CHECK (("starts_on" IS NULL AND "ends_on" IS NULL) OR ("starts_on" IS NOT NULL AND "ends_on" IS NOT NULL AND "ends_on" >= "starts_on"));

-- Var olan adet hedefleri ürün hedefidir.
UPDATE "bonus_plans" SET "target_scope" = 'PRODUCT' WHERE "kind" = 'TARGET' AND "metric" = 'QUANTITY';
