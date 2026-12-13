-- 41. aşama (6): planlama ayarları. İstasyonlar, hazır vardiyalar, kadro
-- kuralları ve dinlenme / ardışık gün kuralları (uyar ya da engelle).
CREATE TYPE "PlanningRuleMode" AS ENUM ('WARN', 'BLOCK');

ALTER TABLE "shifts" ADD COLUMN "station_id" UUID;

CREATE TABLE "stations" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stations_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "stations_account_id_idx" ON "stations"("account_id");
CREATE INDEX "stations_business_id_idx" ON "stations"("business_id");
ALTER TABLE "stations" ADD CONSTRAINT "stations_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stations" ADD CONSTRAINT "stations_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "quick_shifts" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "start_minute" INTEGER NOT NULL,
    "end_minute" INTEGER NOT NULL,
    "station_id" UUID,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quick_shifts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "quick_shifts_minutes_check" CHECK ("start_minute" BETWEEN 0 AND 1439 AND "end_minute" BETWEEN 0 AND 1439 AND "start_minute" <> "end_minute")
);
CREATE INDEX "quick_shifts_account_id_idx" ON "quick_shifts"("account_id");
CREATE INDEX "quick_shifts_business_id_idx" ON "quick_shifts"("business_id");
ALTER TABLE "quick_shifts" ADD CONSTRAINT "quick_shifts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "quick_shifts" ADD CONSTRAINT "quick_shifts_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "staffing_rules" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "weekday" INTEGER,
    "start_minute" INTEGER NOT NULL,
    "end_minute" INTEGER NOT NULL,
    "min_people" INTEGER NOT NULL DEFAULT 0,
    "max_people" INTEGER,
    "mode" "PlanningRuleMode" NOT NULL DEFAULT 'WARN',
    "note" TEXT,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staffing_rules_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "staffing_rules_weekday_check" CHECK ("weekday" IS NULL OR "weekday" BETWEEN 1 AND 7),
    CONSTRAINT "staffing_rules_minutes_check" CHECK ("start_minute" BETWEEN 0 AND 1439 AND "end_minute" BETWEEN 1 AND 1440 AND "end_minute" > "start_minute"),
    CONSTRAINT "staffing_rules_people_check" CHECK ("min_people" BETWEEN 0 AND 500 AND ("max_people" IS NULL OR ("max_people" BETWEEN 1 AND 500 AND "max_people" >= "min_people")) AND ("min_people" > 0 OR "max_people" IS NOT NULL))
);
CREATE INDEX "staffing_rules_account_id_idx" ON "staffing_rules"("account_id");
CREATE INDEX "staffing_rules_branch_id_idx" ON "staffing_rules"("branch_id");
ALTER TABLE "staffing_rules" ADD CONSTRAINT "staffing_rules_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "staffing_rules" ADD CONSTRAINT "staffing_rules_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "planning_rules" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "min_rest_hours" INTEGER NOT NULL DEFAULT 11,
    "rest_mode" "PlanningRuleMode" NOT NULL DEFAULT 'WARN',
    "max_consecutive_days" INTEGER,
    "consecutive_mode" "PlanningRuleMode" NOT NULL DEFAULT 'WARN',
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "planning_rules_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "planning_rules_rest_check" CHECK ("min_rest_hours" BETWEEN 0 AND 24),
    CONSTRAINT "planning_rules_consecutive_check" CHECK ("max_consecutive_days" IS NULL OR "max_consecutive_days" BETWEEN 1 AND 13)
);
CREATE INDEX "planning_rules_account_id_idx" ON "planning_rules"("account_id");
CREATE UNIQUE INDEX "planning_rules_business_id_key" ON "planning_rules"("business_id");
ALTER TABLE "planning_rules" ADD CONSTRAINT "planning_rules_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "planning_rules" ADD CONSTRAINT "planning_rules_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "stations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stations" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stations"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "quick_shifts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "quick_shifts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "quick_shifts"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "staffing_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "staffing_rules" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "staffing_rules"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "planning_rules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "planning_rules" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "planning_rules"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
