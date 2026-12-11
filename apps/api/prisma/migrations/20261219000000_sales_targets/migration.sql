-- 9. aşama: şube ciro hedefi ve hedef altı bildirimi.
-- CreateEnum
CREATE TYPE "SalesTargetStatus" AS ENUM ('MET', 'MISSED', 'NO_DATA');

-- CreateTable
CREATE TABLE "branch_sales_targets" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "daily_amounts" INTEGER[],
    "alert_enabled" BOOLEAN NOT NULL DEFAULT true,
    "alert_threshold_pct" INTEGER NOT NULL DEFAULT 100,
    "check_hour" INTEGER NOT NULL DEFAULT 9,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "branch_sales_targets_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "branch_sales_targets_days_check" CHECK (cardinality("daily_amounts") = 7 AND 0 <= ALL("daily_amounts")),
    CONSTRAINT "branch_sales_targets_threshold_check" CHECK ("alert_threshold_pct" BETWEEN 1 AND 100),
    CONSTRAINT "branch_sales_targets_hour_check" CHECK ("check_hour" BETWEEN 0 AND 23)
);

-- CreateTable
CREATE TABLE "branch_sales_target_results" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "target" INTEGER NOT NULL,
    "net" INTEGER NOT NULL,
    "receipts" INTEGER NOT NULL,
    "status" "SalesTargetStatus" NOT NULL,
    "notified_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "branch_sales_target_results_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "branch_sales_targets_account_id_branch_id_key" ON "branch_sales_targets"("account_id", "branch_id");
CREATE INDEX "branch_sales_targets_account_id_idx" ON "branch_sales_targets"("account_id");
CREATE UNIQUE INDEX "branch_sales_target_results_branch_id_day_key" ON "branch_sales_target_results"("branch_id", "day");
CREATE INDEX "branch_sales_target_results_account_id_idx" ON "branch_sales_target_results"("account_id");

-- AddForeignKey
ALTER TABLE "branch_sales_targets" ADD CONSTRAINT "branch_sales_targets_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "branch_sales_targets" ADD CONSTRAINT "branch_sales_targets_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "branch_sales_target_results" ADD CONSTRAINT "branch_sales_target_results_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "branch_sales_target_results" ADD CONSTRAINT "branch_sales_target_results_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "branch_sales_targets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_sales_targets" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "branch_sales_targets" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "branch_sales_target_results" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_sales_target_results" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "branch_sales_target_results" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Hedef kontrolü hesap seçmeden çalışır: yalnızca bildirimi açık hedefi olan
-- hesapların kimliklerini veren dar bir SECURITY DEFINER işlevi. Kontrolün
-- kendisi uygulama rolüyle, o hesap seçilerek yapılır.
CREATE FUNCTION sales_target_alert_account_ids()
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT DISTINCT "account_id" FROM "branch_sales_targets" WHERE "alert_enabled"
  $$;
REVOKE ALL ON FUNCTION sales_target_alert_account_ids() FROM PUBLIC;
