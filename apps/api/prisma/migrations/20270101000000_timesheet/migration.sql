-- 30. aşama: puantaj ve fazla mesai (işletme ayarı, resmi tatiller, kişiye özel hafta tatili).
-- CreateTable
CREATE TABLE "timesheet_settings" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "daily_limit_minutes" INTEGER,
    "weekly_limit_minutes" INTEGER,
    "weekly_rest_day" INTEGER,
    "overtime_rate_pct" INTEGER NOT NULL DEFAULT 150,
    "rest_day_rate_pct" INTEGER NOT NULL DEFAULT 150,
    "holiday_rate_pct" INTEGER NOT NULL DEFAULT 200,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "timesheet_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "business_holidays" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "date" DATE NOT NULL,
    "name" TEXT NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "business_holidays_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "member_rest_days" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "rest_day" INTEGER NOT NULL,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "member_rest_days_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "timesheet_settings_account_id_idx" ON "timesheet_settings"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "timesheet_settings_account_id_business_id_key" ON "timesheet_settings"("account_id", "business_id");

-- CreateIndex
CREATE INDEX "business_holidays_account_id_idx" ON "business_holidays"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "business_holidays_business_id_date_key" ON "business_holidays"("business_id", "date");

-- CreateIndex
CREATE INDEX "member_rest_days_account_id_idx" ON "member_rest_days"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "member_rest_days_business_id_membership_id_key" ON "member_rest_days"("business_id", "membership_id");

-- AddForeignKey
ALTER TABLE "timesheet_settings" ADD CONSTRAINT "timesheet_settings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "timesheet_settings" ADD CONSTRAINT "timesheet_settings_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_holidays" ADD CONSTRAINT "business_holidays_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_holidays" ADD CONSTRAINT "business_holidays_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_rest_days" ADD CONSTRAINT "member_rest_days_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_rest_days" ADD CONSTRAINT "member_rest_days_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "member_rest_days" ADD CONSTRAINT "member_rest_days_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Değer aralıkları.
ALTER TABLE "timesheet_settings" ADD CONSTRAINT "timesheet_settings_daily_check"
  CHECK ("daily_limit_minutes" IS NULL OR "daily_limit_minutes" BETWEEN 60 AND 1440);
ALTER TABLE "timesheet_settings" ADD CONSTRAINT "timesheet_settings_weekly_check"
  CHECK ("weekly_limit_minutes" IS NULL OR "weekly_limit_minutes" BETWEEN 60 AND 10080);
ALTER TABLE "timesheet_settings" ADD CONSTRAINT "timesheet_settings_rest_day_check"
  CHECK ("weekly_rest_day" IS NULL OR "weekly_rest_day" BETWEEN 1 AND 7);
ALTER TABLE "timesheet_settings" ADD CONSTRAINT "timesheet_settings_rates_check"
  CHECK ("overtime_rate_pct" BETWEEN 100 AND 500 AND "rest_day_rate_pct" BETWEEN 100 AND 500 AND "holiday_rate_pct" BETWEEN 100 AND 500);
ALTER TABLE "member_rest_days" ADD CONSTRAINT "member_rest_days_rest_day_check"
  CHECK ("rest_day" BETWEEN 0 AND 7);

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "timesheet_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "timesheet_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "timesheet_settings"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "business_holidays" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "business_holidays" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "business_holidays"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "member_rest_days" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "member_rest_days" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "member_rest_days"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
