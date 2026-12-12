-- 33. aşama: gün sonu kör sayım (şablon, kalemler, sayımlar, sayılan değerler).
-- CreateEnum
CREATE TYPE "CountItemKind" AS ENUM ('CASH', 'ITEM');

-- CreateEnum
CREATE TYPE "CountExpectation" AS ENUM ('NONE', 'PREVIOUS', 'SALES');

-- CreateEnum
CREATE TYPE "CountSessionStatus" AS ENUM ('ACTIVE', 'VOIDED');

-- CreateTable
CREATE TABLE "count_templates" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID,
    "name" TEXT NOT NULL,
    "created_by_id" UUID,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "count_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "count_template_items" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "kind" "CountItemKind" NOT NULL,
    "name" TEXT NOT NULL,
    "unit" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "expectation" "CountExpectation" NOT NULL DEFAULT 'NONE',
    "product_match" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "opening_amount" INTEGER,
    "tolerance" DECIMAL(14,3),
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "count_template_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "count_sessions" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "template_name" TEXT NOT NULL,
    "business_date" DATE NOT NULL,
    "counted_by_id" UUID NOT NULL,
    "counted_by_name" TEXT NOT NULL,
    "submitted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,
    "status" "CountSessionStatus" NOT NULL DEFAULT 'ACTIVE',
    "voided_by_id" UUID,
    "voided_by_name" TEXT,
    "voided_at" TIMESTAMP(3),
    "void_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "count_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "count_entries" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "kind" "CountItemKind" NOT NULL,
    "name" TEXT NOT NULL,
    "unit" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "expectation" "CountExpectation" NOT NULL,
    "product_match" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "opening_amount" INTEGER,
    "tolerance" DECIMAL(14,3),
    "counted_qty" DECIMAL(14,3),
    "counted_amount" INTEGER,
    "received_qty" DECIMAL(14,3),
    "cash_out_total" INTEGER NOT NULL DEFAULT 0,
    "cash_outs" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "count_entries_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "count_templates_account_id_idx" ON "count_templates"("account_id");

-- CreateIndex
CREATE INDEX "count_templates_business_id_idx" ON "count_templates"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "count_templates_account_id_id_key" ON "count_templates"("account_id", "id");

-- CreateIndex
CREATE INDEX "count_template_items_account_id_idx" ON "count_template_items"("account_id");

-- CreateIndex
CREATE INDEX "count_template_items_template_id_idx" ON "count_template_items"("template_id");

-- CreateIndex
CREATE UNIQUE INDEX "count_template_items_account_id_id_key" ON "count_template_items"("account_id", "id");

-- CreateIndex
CREATE INDEX "count_sessions_account_id_idx" ON "count_sessions"("account_id");

-- CreateIndex
CREATE INDEX "count_sessions_branch_id_business_date_idx" ON "count_sessions"("branch_id", "business_date");

-- CreateIndex
CREATE INDEX "count_sessions_template_id_branch_id_submitted_at_idx" ON "count_sessions"("template_id", "branch_id", "submitted_at");

-- CreateIndex
CREATE UNIQUE INDEX "count_sessions_account_id_id_key" ON "count_sessions"("account_id", "id");

-- CreateIndex
CREATE INDEX "count_entries_account_id_idx" ON "count_entries"("account_id");

-- CreateIndex
CREATE INDEX "count_entries_item_id_idx" ON "count_entries"("item_id");

-- CreateIndex
CREATE UNIQUE INDEX "count_entries_session_id_item_id_key" ON "count_entries"("session_id", "item_id");

-- AddForeignKey
ALTER TABLE "count_templates" ADD CONSTRAINT "count_templates_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "count_templates" ADD CONSTRAINT "count_templates_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "count_templates" ADD CONSTRAINT "count_templates_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "count_template_items" ADD CONSTRAINT "count_template_items_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "count_template_items" ADD CONSTRAINT "count_template_items_account_id_template_id_fkey" FOREIGN KEY ("account_id", "template_id") REFERENCES "count_templates"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "count_sessions" ADD CONSTRAINT "count_sessions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "count_sessions" ADD CONSTRAINT "count_sessions_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "count_sessions" ADD CONSTRAINT "count_sessions_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "count_sessions" ADD CONSTRAINT "count_sessions_account_id_template_id_fkey" FOREIGN KEY ("account_id", "template_id") REFERENCES "count_templates"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "count_sessions" ADD CONSTRAINT "count_sessions_account_id_counted_by_id_fkey" FOREIGN KEY ("account_id", "counted_by_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "count_entries" ADD CONSTRAINT "count_entries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "count_entries" ADD CONSTRAINT "count_entries_account_id_session_id_fkey" FOREIGN KEY ("account_id", "session_id") REFERENCES "count_sessions"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "count_entries" ADD CONSTRAINT "count_entries_account_id_item_id_fkey" FOREIGN KEY ("account_id", "item_id") REFERENCES "count_template_items"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Aynı şablon, şube ve iş günü için tek geçerli sayım (geçersiz sayılanlar hariç).
CREATE UNIQUE INDEX "count_sessions_active_day_key" ON "count_sessions"("template_id", "branch_id", "business_date") WHERE "status" = 'ACTIVE';

-- Değer kuralları.
ALTER TABLE "count_template_items" ADD CONSTRAINT "count_template_items_values_check"
  CHECK (("opening_amount" IS NULL OR "opening_amount" BETWEEN 0 AND 100000000000)
     AND ("tolerance" IS NULL OR "tolerance" >= 0)
     AND ("kind" = 'ITEM' OR "expectation" IN ('NONE', 'SALES')));
ALTER TABLE "count_entries" ADD CONSTRAINT "count_entries_values_check"
  CHECK ((("kind" = 'CASH' AND "counted_amount" IS NOT NULL AND "counted_amount" >= 0 AND "counted_qty" IS NULL AND "received_qty" IS NULL)
      OR ("kind" = 'ITEM' AND "counted_qty" IS NOT NULL AND "counted_qty" >= 0 AND "counted_amount" IS NULL AND "cash_out_total" = 0))
     AND "cash_out_total" >= 0 AND ("received_qty" IS NULL OR "received_qty" >= 0));

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "count_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "count_templates" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "count_templates"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "count_template_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "count_template_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "count_template_items"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "count_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "count_sessions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "count_sessions"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "count_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "count_entries" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "count_entries"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Yeni izinler mevcut rollere (bkz. 20261217000000_sales): sahip her şeyi,
-- şablondan gelen roller kendi kapsamlarında alır. Sayım girişi herkese açık,
-- fark ve şablon yönetimi yöneticilere.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, p.scope::"PermissionScope"
FROM "roles" r
JOIN (VALUES
  ('OWNER', 'COUNT_SUBMIT', 'OWN'),
  ('OWNER', 'COUNT_MANAGE', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'COUNT_SUBMIT', 'OWN'),
  ('BUSINESS_MANAGER', 'COUNT_MANAGE', 'BUSINESS'),
  ('BRANCH_MANAGER', 'COUNT_SUBMIT', 'OWN'),
  ('BRANCH_MANAGER', 'COUNT_MANAGE', 'BRANCH'),
  ('SHIFT_LEAD', 'COUNT_SUBMIT', 'OWN'),
  ('STAFF', 'COUNT_SUBMIT', 'OWN')
) AS p(template, permission, scope)
  ON (p.template = 'OWNER' AND r."is_owner") OR (p.template <> 'OWNER' AND r."template_key" = p.template)
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
