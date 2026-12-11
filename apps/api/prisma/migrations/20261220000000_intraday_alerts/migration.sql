-- 10. aşama: gün içi ciro uyarıları ve kişisel bildirim tercihleri.
-- CreateEnum
CREATE TYPE "SalesAlertKind" AS ENUM ('BEHIND_TARGET', 'NO_SALES');

-- AlterTable
ALTER TABLE "branch_sales_targets"
  ADD COLUMN "open_hour" INTEGER NOT NULL DEFAULT 9,
  ADD COLUMN "close_hour" INTEGER NOT NULL DEFAULT 23,
  ADD COLUMN "intraday_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "intraday_threshold_pct" INTEGER NOT NULL DEFAULT 80,
  ADD COLUMN "intraday_from_hour" INTEGER NOT NULL DEFAULT 13,
  ADD COLUMN "no_sales_minutes" INTEGER NOT NULL DEFAULT 0,
  ADD CONSTRAINT "branch_sales_targets_hours_check" CHECK ("open_hour" BETWEEN 0 AND 23 AND "close_hour" BETWEEN 1 AND 24 AND "close_hour" > "open_hour"),
  ADD CONSTRAINT "branch_sales_targets_intraday_check" CHECK (
    "intraday_threshold_pct" BETWEEN 1 AND 100
    AND "intraday_from_hour" >= "open_hour" AND "intraday_from_hour" < "close_hour"
  ),
  ADD CONSTRAINT "branch_sales_targets_no_sales_check" CHECK ("no_sales_minutes" = 0 OR "no_sales_minutes" BETWEEN 30 AND 720);

-- CreateTable
CREATE TABLE "branch_sales_alerts" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "kind" "SalesAlertKind" NOT NULL,
    "ref" TEXT NOT NULL DEFAULT '',
    "net" INTEGER NOT NULL,
    "expected" INTEGER,
    "notified_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "branch_sales_alerts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_preferences" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "muted_in_app" TEXT[],
    "muted_push" TEXT[],
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "branch_sales_alerts_account_id_idx" ON "branch_sales_alerts"("account_id");
CREATE UNIQUE INDEX "branch_sales_alerts_branch_id_day_kind_ref_key" ON "branch_sales_alerts"("branch_id", "day", "kind", "ref");
CREATE INDEX "notification_preferences_account_id_idx" ON "notification_preferences"("account_id");
CREATE UNIQUE INDEX "notification_preferences_account_id_membership_id_key" ON "notification_preferences"("account_id", "membership_id");

-- AddForeignKey
ALTER TABLE "branch_sales_alerts" ADD CONSTRAINT "branch_sales_alerts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "branch_sales_alerts" ADD CONSTRAINT "branch_sales_alerts_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notification_preferences" ADD CONSTRAINT "notification_preferences_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "branch_sales_alerts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_sales_alerts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "branch_sales_alerts" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "notification_preferences" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notification_preferences" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "notification_preferences" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Zamanlayıcının baktığı hesaplar: dünün kontrolü, gün içi uyarı ya da
-- satış yok uyarısı açık olan hedefi bulunanlar.
CREATE OR REPLACE FUNCTION sales_target_alert_account_ids()
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT DISTINCT "account_id" FROM "branch_sales_targets"
    WHERE "alert_enabled" OR "intraday_enabled" OR "no_sales_minutes" > 0
  $$;
REVOKE ALL ON FUNCTION sales_target_alert_account_ids() FROM PUBLIC;
