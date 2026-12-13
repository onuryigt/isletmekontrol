-- POS-4: tek promosyon motoru (kampanya, happy hour, süreli indirim): koşul +
-- zaman + etki + öncelik; kaleme ve adisyona promosyon indirimi ve açıklama.

ALTER TABLE "pos_ticket_lines" ADD COLUMN     "promo_discount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "promo_id" UUID,
ADD COLUMN     "promo_name" TEXT;

ALTER TABLE "pos_tickets" ADD COLUMN     "promo_discount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "promo_notes" JSONB;

CREATE TABLE "pos_promotions" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "stackable" BOOLEAN NOT NULL DEFAULT false,
    "item_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "category_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "trigger_item_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "trigger_category_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "trigger_qty" INTEGER NOT NULL DEFAULT 1,
    "min_subtotal" INTEGER,
    "order_types" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "branch_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "require_customer" BOOLEAN NOT NULL DEFAULT false,
    "starts_at" TIMESTAMP(3),
    "ends_at" TIMESTAMP(3),
    "weekdays" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "daily_start" TEXT,
    "daily_end" TEXT,
    "effect_type" TEXT NOT NULL,
    "effect_value" INTEGER NOT NULL DEFAULT 0,
    "buy_qty" INTEGER,
    "pay_qty" INTEGER,
    "scope" TEXT NOT NULL DEFAULT 'LINE',
    "archived_at" TIMESTAMP(3),
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_promotions_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "pos_promotions_account_id_idx" ON "pos_promotions"("account_id");

CREATE INDEX "pos_promotions_business_id_idx" ON "pos_promotions"("business_id");

ALTER TABLE "pos_promotions" ADD CONSTRAINT "pos_promotions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_promotions" ADD CONSTRAINT "pos_promotions_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "pos_promotions" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "pos_promotions" FORCE ROW LEVEL SECURITY;

CREATE POLICY tenant_isolation ON "pos_promotions" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
