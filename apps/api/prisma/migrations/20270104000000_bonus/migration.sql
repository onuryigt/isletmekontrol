-- 35. aşama: prim ve hedef (kademeli hedef primi, puan ve ödül, hakediş ödendi kaydı, elle puan).
-- CreateEnum
CREATE TYPE "BonusPlanKind" AS ENUM ('TARGET', 'POINTS');

-- CreateEnum
CREATE TYPE "BonusPeriod" AS ENUM ('WEEKLY', 'MONTHLY');

-- CreateEnum
CREATE TYPE "BonusMetric" AS ENUM ('REVENUE', 'QUANTITY', 'RECEIPTS');

-- CreateEnum
CREATE TYPE "BonusAttribution" AS ENUM ('SHIFT', 'BRANCH');

-- CreateTable
CREATE TABLE "bonus_plans" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID,
    "name" TEXT NOT NULL,
    "kind" "BonusPlanKind" NOT NULL,
    "period" "BonusPeriod" NOT NULL DEFAULT 'MONTHLY',
    "metric" "BonusMetric" NOT NULL DEFAULT 'REVENUE',
    "attribution" "BonusAttribution" NOT NULL DEFAULT 'SHIFT',
    "product_match" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "role_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "member_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "tiers" JSONB NOT NULL DEFAULT '[]',
    "points_per_task" INTEGER NOT NULL DEFAULT 0,
    "product_points" JSONB NOT NULL DEFAULT '[]',
    "rewards" JSONB NOT NULL DEFAULT '[]',
    "created_by_id" UUID,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bonus_plans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bonus_payouts" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "reward_points" INTEGER NOT NULL DEFAULT 0,
    "reward_label" TEXT,
    "value" DECIMAL(16,3) NOT NULL,
    "amount" INTEGER NOT NULL DEFAULT 0,
    "paid_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "paid_by_id" UUID,
    "paid_by_name" TEXT NOT NULL,
    "note" TEXT,

    CONSTRAINT "bonus_payouts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bonus_point_adjustments" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "business_date" DATE NOT NULL,
    "points" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bonus_point_adjustments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "bonus_plans_account_id_idx" ON "bonus_plans"("account_id");

-- CreateIndex
CREATE INDEX "bonus_plans_business_id_idx" ON "bonus_plans"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "bonus_plans_account_id_id_key" ON "bonus_plans"("account_id", "id");

-- CreateIndex
CREATE INDEX "bonus_payouts_account_id_idx" ON "bonus_payouts"("account_id");

-- CreateIndex
CREATE INDEX "bonus_payouts_membership_id_idx" ON "bonus_payouts"("membership_id");

-- CreateIndex
CREATE UNIQUE INDEX "bonus_payouts_plan_id_membership_id_period_start_reward_poi_key" ON "bonus_payouts"("plan_id", "membership_id", "period_start", "reward_points");

-- CreateIndex
CREATE INDEX "bonus_point_adjustments_account_id_idx" ON "bonus_point_adjustments"("account_id");

-- CreateIndex
CREATE INDEX "bonus_point_adjustments_plan_id_business_date_idx" ON "bonus_point_adjustments"("plan_id", "business_date");

-- AddForeignKey
ALTER TABLE "bonus_plans" ADD CONSTRAINT "bonus_plans_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bonus_plans" ADD CONSTRAINT "bonus_plans_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bonus_plans" ADD CONSTRAINT "bonus_plans_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bonus_payouts" ADD CONSTRAINT "bonus_payouts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bonus_payouts" ADD CONSTRAINT "bonus_payouts_account_id_plan_id_fkey" FOREIGN KEY ("account_id", "plan_id") REFERENCES "bonus_plans"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bonus_payouts" ADD CONSTRAINT "bonus_payouts_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bonus_point_adjustments" ADD CONSTRAINT "bonus_point_adjustments_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bonus_point_adjustments" ADD CONSTRAINT "bonus_point_adjustments_account_id_plan_id_fkey" FOREIGN KEY ("account_id", "plan_id") REFERENCES "bonus_plans"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bonus_point_adjustments" ADD CONSTRAINT "bonus_point_adjustments_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Değer kuralları.
ALTER TABLE "bonus_plans" ADD CONSTRAINT "bonus_plans_values_check"
  CHECK ("points_per_task" BETWEEN 0 AND 100000
     AND jsonb_typeof("tiers") = 'array' AND jsonb_typeof("product_points") = 'array' AND jsonb_typeof("rewards") = 'array');
ALTER TABLE "bonus_payouts" ADD CONSTRAINT "bonus_payouts_values_check"
  CHECK ("amount" >= 0 AND "reward_points" >= 0 AND "period_end" >= "period_start");
ALTER TABLE "bonus_point_adjustments" ADD CONSTRAINT "bonus_point_adjustments_values_check"
  CHECK ("points" <> 0 AND "points" BETWEEN -100000 AND 100000);

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "bonus_plans" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "bonus_plans" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "bonus_plans"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "bonus_payouts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "bonus_payouts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "bonus_payouts"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "bonus_point_adjustments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "bonus_point_adjustments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "bonus_point_adjustments"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Yeni izinler mevcut rollere (bkz. 20270103000000_blind_count). Prim parayla
-- ilgili: planları yalnızca sahip ve işletme yöneticisi yönetir; herkes
-- kendi primini görür. Modül (BONUS) yeni ve eski bütün hesaplarda kapalı başlar.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, p.scope::"PermissionScope"
FROM "roles" r
JOIN (VALUES
  ('OWNER', 'BONUS_SELF', 'OWN'),
  ('OWNER', 'BONUS_MANAGE', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'BONUS_SELF', 'OWN'),
  ('BUSINESS_MANAGER', 'BONUS_MANAGE', 'BUSINESS'),
  ('BRANCH_MANAGER', 'BONUS_SELF', 'OWN'),
  ('SHIFT_LEAD', 'BONUS_SELF', 'OWN'),
  ('STAFF', 'BONUS_SELF', 'OWN')
) AS p(template, permission, scope)
  ON (p.template = 'OWNER' AND r."is_owner") OR (p.template <> 'OWNER' AND r."template_key" = p.template)
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
