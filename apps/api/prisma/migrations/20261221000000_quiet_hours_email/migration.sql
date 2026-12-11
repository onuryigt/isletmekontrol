-- 11. aşama: sessiz saatler, e-posta bildirim tercihi, sessiz saat kuyruğu
-- ve gece yarısını geçen şube çalışma saatleri.

-- CreateEnum
CREATE TYPE "QuietMode" AS ENUM ('DIGEST', 'SKIP');

-- AlterTable: kişisel e-posta tercihi ve sessiz saatler.
ALTER TABLE "notification_preferences"
  ADD COLUMN "email_on" TEXT[] DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "quiet_enabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "quiet_start" INTEGER NOT NULL DEFAULT 1320,
  ADD COLUMN "quiet_end" INTEGER NOT NULL DEFAULT 480,
  ADD COLUMN "quiet_time_zone" TEXT NOT NULL DEFAULT 'Europe/Istanbul',
  ADD COLUMN "quiet_mode" "QuietMode" NOT NULL DEFAULT 'DIGEST',
  ADD CONSTRAINT "notification_preferences_quiet_check" CHECK (
    "quiet_start" BETWEEN 0 AND 1439 AND "quiet_end" BETWEEN 0 AND 1439 AND "quiet_start" <> "quiet_end"
  );

-- AlterTable: kapanış açılıştan küçükse şube gece yarısını geçerek çalışır
-- (ör. 18–02). Gün içi kontrol saati açık saatlerin içinde olmalı.
ALTER TABLE "branch_sales_targets"
  DROP CONSTRAINT "branch_sales_targets_hours_check",
  DROP CONSTRAINT "branch_sales_targets_intraday_check",
  ADD CONSTRAINT "branch_sales_targets_hours_check" CHECK ("open_hour" BETWEEN 0 AND 23 AND "close_hour" BETWEEN 1 AND 24 AND "close_hour" <> "open_hour"),
  ADD CONSTRAINT "branch_sales_targets_intraday_check" CHECK (
    "intraday_threshold_pct" BETWEEN 1 AND 100
    AND "intraday_from_hour" BETWEEN 0 AND 23
    AND CASE
      WHEN "close_hour" > "open_hour" THEN "intraday_from_hour" >= "open_hour" AND "intraday_from_hour" < "close_hour"
      ELSE "intraday_from_hour" >= "open_hour" OR "intraday_from_hour" < "close_hour"
    END
  );

-- CreateTable
CREATE TABLE "branch_quiet_hours" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "use_open_hours" BOOLEAN NOT NULL DEFAULT false,
    "start" INTEGER NOT NULL DEFAULT 1380,
    "end" INTEGER NOT NULL DEFAULT 480,
    "mode" "QuietMode" NOT NULL DEFAULT 'DIGEST',
    "updated_by_id" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "branch_quiet_hours_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "branch_quiet_hours_range_check" CHECK ("start" BETWEEN 0 AND 1439 AND "end" BETWEEN 0 AND 1439 AND "start" <> "end")
);

-- CreateTable
CREATE TABLE "notification_outbox" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "branch_id" UUID,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "link" TEXT,
    "release_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notification_outbox_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "branch_quiet_hours_account_id_idx" ON "branch_quiet_hours"("account_id");
CREATE UNIQUE INDEX "branch_quiet_hours_account_id_branch_id_key" ON "branch_quiet_hours"("account_id", "branch_id");
CREATE INDEX "notification_outbox_account_id_idx" ON "notification_outbox"("account_id");
CREATE INDEX "notification_outbox_release_at_idx" ON "notification_outbox"("release_at");
CREATE INDEX "notification_outbox_membership_id_idx" ON "notification_outbox"("membership_id");

-- AddForeignKey
ALTER TABLE "branch_quiet_hours" ADD CONSTRAINT "branch_quiet_hours_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "branch_quiet_hours" ADD CONSTRAINT "branch_quiet_hours_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notification_outbox" ADD CONSTRAINT "notification_outbox_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "branch_quiet_hours" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_quiet_hours" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "branch_quiet_hours" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "notification_outbox" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "notification_outbox" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "notification_outbox" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Kuyruk zamanlayıcısının baktığı hesaplar: gönderim zamanı gelmiş satırı olanlar.
CREATE OR REPLACE FUNCTION notification_outbox_due_account_ids(due_before TIMESTAMP(3))
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT DISTINCT "account_id" FROM "notification_outbox" WHERE "release_at" <= due_before
  $$;
REVOKE ALL ON FUNCTION notification_outbox_due_account_ids(TIMESTAMP(3)) FROM PUBLIC;
