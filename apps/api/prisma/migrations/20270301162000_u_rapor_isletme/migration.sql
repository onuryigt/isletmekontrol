-- Üstünlük turu (u-rapor-isletme): aylık ciro bütçesi ve personel indiriminde
-- kişi başı aylık limit.

-- Şube-ay ciro bütçesi (kuruş). Bir şubenin bir ayı için tek satır.
CREATE TABLE "branch_revenue_budgets" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "year" INTEGER NOT NULL,
    "month" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "alert_threshold_pct" INTEGER NOT NULL DEFAULT 90,
    "alerted_at" TIMESTAMP(3),
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "branch_revenue_budgets_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "branch_revenue_budgets_month_check" CHECK ("month" BETWEEN 1 AND 12),
    CONSTRAINT "branch_revenue_budgets_year_check" CHECK ("year" BETWEEN 2000 AND 2100),
    CONSTRAINT "branch_revenue_budgets_amount_check" CHECK ("amount" > 0 AND "amount" <= 2000000000),
    CONSTRAINT "branch_revenue_budgets_threshold_check" CHECK ("alert_threshold_pct" BETWEEN 1 AND 100)
);

CREATE UNIQUE INDEX "branch_revenue_budgets_branch_id_year_month_key" ON "branch_revenue_budgets"("branch_id", "year", "month");
CREATE INDEX "branch_revenue_budgets_account_id_year_idx" ON "branch_revenue_budgets"("account_id", "year");

ALTER TABLE "branch_revenue_budgets" ADD CONSTRAINT "branch_revenue_budgets_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "branch_revenue_budgets" ADD CONSTRAINT "branch_revenue_budgets_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "branch_revenue_budgets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_revenue_budgets" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "branch_revenue_budgets" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Bütçe sapma kontrolü hesap seçmeden başlar: yalnız verilen ayda bütçesi
-- olan hesapların kimliklerini veren dar bir SECURITY DEFINER işlevi.
CREATE FUNCTION revenue_budget_account_ids(p_year integer, p_month integer)
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT DISTINCT "account_id" FROM "branch_revenue_budgets"
    WHERE "year" = p_year AND "month" = p_month AND "alerted_at" IS NULL
  $$;
REVOKE ALL ON FUNCTION revenue_budget_account_ids(integer, integer) FROM PUBLIC;

-- Personel indirimi: kişinin bir takvim ayında puanla alabileceği en yüksek
-- tutar (kuruş). Boş: sınır yok.
ALTER TABLE "pos_staff_points" ADD COLUMN "monthly_limit" INTEGER;
ALTER TABLE "pos_staff_points" ADD CONSTRAINT "pos_staff_points_monthly_limit_check" CHECK ("monthly_limit" IS NULL OR "monthly_limit" >= 0);
