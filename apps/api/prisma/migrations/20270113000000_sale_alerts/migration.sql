-- 37. aşama: şüpheli işlem kuralları (şube ayarı), fiş incelemesi ve
-- "tamamlandıktan sonra iptal" işareti.
CREATE TYPE "SaleReviewStatus" AS ENUM ('OK', 'ISSUE');

ALTER TABLE "sales" ADD COLUMN "cancelled_after_close" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "sale_alert_settings" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "notify_enabled" BOOLEAN NOT NULL DEFAULT true,
    "cancel_enabled" BOOLEAN NOT NULL DEFAULT true,
    "cancel_min_total" INTEGER NOT NULL DEFAULT 0,
    "return_enabled" BOOLEAN NOT NULL DEFAULT true,
    "return_min_total" INTEGER NOT NULL DEFAULT 0,
    "discount_enabled" BOOLEAN NOT NULL DEFAULT true,
    "discount_min_pct" INTEGER NOT NULL DEFAULT 20,
    "discount_min_total" INTEGER NOT NULL DEFAULT 0,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sale_alert_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "sale_alert_settings_cancel_min_total_check" CHECK ("cancel_min_total" >= 0),
    CONSTRAINT "sale_alert_settings_return_min_total_check" CHECK ("return_min_total" >= 0),
    CONSTRAINT "sale_alert_settings_discount_min_total_check" CHECK ("discount_min_total" >= 0),
    CONSTRAINT "sale_alert_settings_discount_min_pct_check" CHECK ("discount_min_pct" BETWEEN 1 AND 100)
);

CREATE TABLE "sale_reviews" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "sale_id" UUID NOT NULL,
    "status" "SaleReviewStatus" NOT NULL,
    "note" TEXT,
    "reviewed_by_id" UUID,
    "reviewer_name" TEXT,
    "reviewed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sale_reviews_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "sale_alert_settings_account_id_idx" ON "sale_alert_settings"("account_id");
CREATE UNIQUE INDEX "sale_alert_settings_account_id_branch_id_key" ON "sale_alert_settings"("account_id", "branch_id");
CREATE UNIQUE INDEX "sale_reviews_sale_id_key" ON "sale_reviews"("sale_id");
CREATE INDEX "sale_reviews_account_id_idx" ON "sale_reviews"("account_id");
CREATE UNIQUE INDEX "sale_reviews_account_id_sale_id_key" ON "sale_reviews"("account_id", "sale_id");

-- Şüpheli işlem listesi iptal ve iadeleri şube ve tarihe göre tarar.
CREATE INDEX "sales_branch_id_status_sold_at_idx" ON "sales"("branch_id", "status", "sold_at");

ALTER TABLE "sale_alert_settings" ADD CONSTRAINT "sale_alert_settings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sale_alert_settings" ADD CONSTRAINT "sale_alert_settings_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sale_reviews" ADD CONSTRAINT "sale_reviews_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sale_reviews" ADD CONSTRAINT "sale_reviews_account_id_sale_id_fkey" FOREIGN KEY ("account_id", "sale_id") REFERENCES "sales"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sale_reviews" ADD CONSTRAINT "sale_reviews_reviewed_by_id_fkey" FOREIGN KEY ("reviewed_by_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "sale_alert_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sale_alert_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "sale_alert_settings"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "sale_reviews" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sale_reviews" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "sale_reviews"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
