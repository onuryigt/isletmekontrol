-- 41. aşama (1): mola hakkı kuralları, günlük toplam mola hakkı, giriş-çıkış
-- kuralları ve mola aşım bildirimi alanları.
CREATE TYPE "BreakAllowanceTarget" AS ENUM ('BUSINESS', 'ROLE', 'MEMBER');

-- Kioskun dönen dört haneli kodu da bir giriş yöntemidir.
ALTER TYPE "AttendanceMethod" ADD VALUE 'CODE';

ALTER TABLE "attendance_breaks"
  ADD COLUMN "method" "AttendanceMethod" NOT NULL DEFAULT 'APP',
  ADD COLUMN "alert_level" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "forgotten_alerted_at" TIMESTAMP(3);

CREATE TABLE "break_entitlement_rules" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "min_shift_minutes" INTEGER NOT NULL,
    "max_shift_minutes" INTEGER,
    "break_minutes" INTEGER NOT NULL,
    "max_breaks" INTEGER,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "break_entitlement_rules_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "break_entitlement_rules_range_check" CHECK ("min_shift_minutes" >= 0 AND ("max_shift_minutes" IS NULL OR "max_shift_minutes" > "min_shift_minutes")),
    CONSTRAINT "break_entitlement_rules_minutes_check" CHECK ("break_minutes" BETWEEN 0 AND 600),
    CONSTRAINT "break_entitlement_rules_count_check" CHECK ("max_breaks" IS NULL OR "max_breaks" BETWEEN 1 AND 20)
);
CREATE INDEX "break_entitlement_rules_account_id_idx" ON "break_entitlement_rules"("account_id");
CREATE INDEX "break_entitlement_rules_business_id_idx" ON "break_entitlement_rules"("business_id");
ALTER TABLE "break_entitlement_rules" ADD CONSTRAINT "break_entitlement_rules_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "break_entitlement_rules" ADD CONSTRAINT "break_entitlement_rules_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "break_allowances" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "target" "BreakAllowanceTarget" NOT NULL,
    "role_id" UUID,
    "membership_id" UUID,
    "daily_minutes" INTEGER NOT NULL,
    "max_breaks" INTEGER,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "break_allowances_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "break_allowances_minutes_check" CHECK ("daily_minutes" BETWEEN 0 AND 600),
    CONSTRAINT "break_allowances_count_check" CHECK ("max_breaks" IS NULL OR "max_breaks" BETWEEN 1 AND 20),
    CONSTRAINT "break_allowances_target_check" CHECK (
      ("target" = 'BUSINESS' AND "role_id" IS NULL AND "membership_id" IS NULL) OR
      ("target" = 'ROLE' AND "role_id" IS NOT NULL AND "membership_id" IS NULL) OR
      ("target" = 'MEMBER' AND "role_id" IS NULL AND "membership_id" IS NOT NULL))
);
CREATE INDEX "break_allowances_account_id_idx" ON "break_allowances"("account_id");
CREATE INDEX "break_allowances_business_id_idx" ON "break_allowances"("business_id");
CREATE UNIQUE INDEX "break_allowances_business_key" ON "break_allowances"("business_id") WHERE "target" = 'BUSINESS';
CREATE UNIQUE INDEX "break_allowances_role_key" ON "break_allowances"("business_id", "role_id") WHERE "target" = 'ROLE';
CREATE UNIQUE INDEX "break_allowances_member_key" ON "break_allowances"("business_id", "membership_id") WHERE "target" = 'MEMBER';
ALTER TABLE "break_allowances" ADD CONSTRAINT "break_allowances_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "break_allowances" ADD CONSTRAINT "break_allowances_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "break_allowances" ADD CONSTRAINT "break_allowances_account_id_role_id_fkey" FOREIGN KEY ("account_id", "role_id") REFERENCES "roles"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "break_allowances" ADD CONSTRAINT "break_allowances_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "attendance_policies" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "break_notify_enabled" BOOLEAN NOT NULL DEFAULT true,
    "forgotten_break_minutes" INTEGER NOT NULL DEFAULT 120,
    "break_block_on_exhausted" BOOLEAN NOT NULL DEFAULT false,
    "second_confirm_enabled" BOOLEAN NOT NULL DEFAULT false,
    "early_check_in_minutes" INTEGER NOT NULL DEFAULT 30,
    "late_check_out_minutes" INTEGER NOT NULL DEFAULT 30,
    "early_check_out_minutes" INTEGER NOT NULL DEFAULT 15,
    "code_entry_enabled" BOOLEAN NOT NULL DEFAULT true,
    "code_max_attempts" INTEGER NOT NULL DEFAULT 5,
    "code_lock_seconds" INTEGER NOT NULL DEFAULT 60,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_policies_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "attendance_policies_forgotten_check" CHECK ("forgotten_break_minutes" BETWEEN 30 AND 720),
    CONSTRAINT "attendance_policies_threshold_check" CHECK ("early_check_in_minutes" BETWEEN 5 AND 240 AND "late_check_out_minutes" BETWEEN 5 AND 240 AND "early_check_out_minutes" BETWEEN 5 AND 240),
    CONSTRAINT "attendance_policies_code_check" CHECK ("code_max_attempts" BETWEEN 3 AND 10 AND "code_lock_seconds" BETWEEN 30 AND 900)
);
CREATE INDEX "attendance_policies_account_id_idx" ON "attendance_policies"("account_id");
CREATE UNIQUE INDEX "attendance_policies_account_id_business_id_key" ON "attendance_policies"("account_id", "business_id");
ALTER TABLE "attendance_policies" ADD CONSTRAINT "attendance_policies_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "attendance_policies" ADD CONSTRAINT "attendance_policies_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "break_entitlement_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "break_entitlement_rules" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "break_entitlement_rules"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "break_allowances" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "break_allowances" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "break_allowances"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "attendance_policies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_policies" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "attendance_policies"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Zamanlayıcı için: açık molası olan hesaplar (mola aşımı ve unutulan mola uyarısı).
CREATE FUNCTION open_break_account_ids()
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT DISTINCT "account_id" FROM "attendance_breaks" WHERE "ended_at" IS NULL
  $$;
REVOKE ALL ON FUNCTION open_break_account_ids() FROM PUBLIC;
