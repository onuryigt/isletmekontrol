-- 40. aşama: izin bakiyesi, yöneticinin doğrudan izin ataması ve iptali,
-- saatlik izin, izin türü ayarları (ücretli / ücretsiz), çalışma koşulları,
-- değişken hafta tatili işareti.

ALTER TABLE "leave_requests"
  ADD COLUMN "start_minute" INTEGER,
  ADD COLUMN "end_minute" INTEGER,
  ADD COLUMN "work_days" DOUBLE PRECISION,
  ADD COLUMN "assigned_by_id" UUID,
  ADD COLUMN "cancelled_by_id" UUID,
  ADD COLUMN "cancelled_at" TIMESTAMP(3),
  ADD COLUMN "cancel_note" TEXT,
  ADD CONSTRAINT "leave_requests_minutes_check" CHECK (
    ("start_minute" IS NULL AND "end_minute" IS NULL)
    OR ("start_minute" >= 0 AND "end_minute" <= 1440 AND "start_minute" < "end_minute" AND "start_date" = "end_date")
  ),
  ADD CONSTRAINT "leave_requests_work_days_check" CHECK ("work_days" IS NULL OR "work_days" >= 0);

CREATE TYPE "LeaveAdjustmentKind" AS ENUM ('OPENING', 'CORRECTION', 'PAID_OUT');

CREATE TABLE "leave_type_settings" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "type" "LeaveType" NOT NULL,
    "paid" BOOLEAN NOT NULL,
    "deducts_balance" BOOLEAN NOT NULL,
    "requestable" BOOLEAN NOT NULL DEFAULT true,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "leave_type_settings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "leave_policies" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "days_tier1" INTEGER NOT NULL DEFAULT 14,
    "days_tier2" INTEGER NOT NULL DEFAULT 20,
    "days_tier3" INTEGER NOT NULL DEFAULT 26,
    "min_days_young_old" INTEGER NOT NULL DEFAULT 20,
    "wait_first_year" BOOLEAN NOT NULL DEFAULT true,
    "max_carry_days" INTEGER,
    "exclude_holidays" BOOLEAN NOT NULL DEFAULT true,
    "default_weekly_days" INTEGER NOT NULL DEFAULT 6,
    "default_daily_minutes" INTEGER NOT NULL DEFAULT 450,
    "default_paid_weekly_off" BOOLEAN NOT NULL DEFAULT true,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "leave_policies_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "leave_policies_days_check" CHECK ("days_tier1" BETWEEN 0 AND 365 AND "days_tier2" BETWEEN 0 AND 365 AND "days_tier3" BETWEEN 0 AND 365 AND "min_days_young_old" BETWEEN 0 AND 365),
    CONSTRAINT "leave_policies_carry_check" CHECK ("max_carry_days" IS NULL OR "max_carry_days" BETWEEN 0 AND 365),
    CONSTRAINT "leave_policies_work_check" CHECK ("default_weekly_days" BETWEEN 1 AND 7 AND "default_daily_minutes" BETWEEN 30 AND 1440)
);

CREATE TABLE "member_work_conditions" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "effective_from" DATE NOT NULL,
    "weekly_days" INTEGER NOT NULL,
    "daily_minutes" INTEGER NOT NULL,
    "paid_weekly_off" BOOLEAN NOT NULL,
    "annual_leave_days" INTEGER,
    "overtime_rate_pct" INTEGER,
    "note" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "member_work_conditions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "member_work_conditions_values_check" CHECK (
      "weekly_days" BETWEEN 1 AND 7 AND "daily_minutes" BETWEEN 30 AND 1440
      AND ("annual_leave_days" IS NULL OR "annual_leave_days" BETWEEN 0 AND 365)
      AND ("overtime_rate_pct" IS NULL OR "overtime_rate_pct" BETWEEN 100 AND 500)
    )
);

CREATE TABLE "leave_balance_adjustments" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "effective_on" DATE NOT NULL,
    "days" DOUBLE PRECISION NOT NULL,
    "kind" "LeaveAdjustmentKind" NOT NULL,
    "note" TEXT NOT NULL,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "leave_balance_adjustments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "leave_balance_adjustments_days_check" CHECK ("days" <> 0 AND "days" BETWEEN -365 AND 365)
);

CREATE TABLE "weekly_off_days" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "note" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "weekly_off_days_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "leave_type_settings_account_id_type_key" ON "leave_type_settings"("account_id", "type");
CREATE INDEX "leave_type_settings_account_id_idx" ON "leave_type_settings"("account_id");
CREATE UNIQUE INDEX "leave_policies_account_id_key" ON "leave_policies"("account_id");
CREATE UNIQUE INDEX "member_work_conditions_account_id_membership_id_effective_from_key" ON "member_work_conditions"("account_id", "membership_id", "effective_from");
CREATE INDEX "member_work_conditions_account_id_idx" ON "member_work_conditions"("account_id");
CREATE INDEX "leave_balance_adjustments_account_id_idx" ON "leave_balance_adjustments"("account_id");
CREATE INDEX "leave_balance_adjustments_membership_id_idx" ON "leave_balance_adjustments"("membership_id");
CREATE UNIQUE INDEX "weekly_off_days_account_id_membership_id_day_key" ON "weekly_off_days"("account_id", "membership_id", "day");
CREATE INDEX "weekly_off_days_account_id_idx" ON "weekly_off_days"("account_id");

ALTER TABLE "leave_type_settings" ADD CONSTRAINT "leave_type_settings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "leave_policies" ADD CONSTRAINT "leave_policies_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "member_work_conditions" ADD CONSTRAINT "member_work_conditions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "member_work_conditions" ADD CONSTRAINT "member_work_conditions_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "leave_balance_adjustments" ADD CONSTRAINT "leave_balance_adjustments_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "leave_balance_adjustments" ADD CONSTRAINT "leave_balance_adjustments_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "weekly_off_days" ADD CONSTRAINT "weekly_off_days_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "weekly_off_days" ADD CONSTRAINT "weekly_off_days_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "leave_type_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "leave_type_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "leave_type_settings"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "leave_policies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "leave_policies" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "leave_policies"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "member_work_conditions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "member_work_conditions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "member_work_conditions"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "leave_balance_adjustments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "leave_balance_adjustments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "leave_balance_adjustments"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "weekly_off_days" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "weekly_off_days" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "weekly_off_days"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Yeni izin: yöneticinin doğrudan izin ataması, iptali, bakiye düzeltmesi ve
-- izin ayarları. Mevcut hesaplarda izin onaylayabilen hazır rollere verilir.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, p.scope::"PermissionScope"
FROM "roles" r
JOIN (VALUES
  ('OWNER', 'LEAVE_MANAGE', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'LEAVE_MANAGE', 'BUSINESS'),
  ('BRANCH_MANAGER', 'LEAVE_MANAGE', 'BRANCH')
) AS p(template, permission, scope)
  ON (p.template = 'OWNER' AND r."is_owner") OR (p.template <> 'OWNER' AND r."template_key" = p.template)
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
