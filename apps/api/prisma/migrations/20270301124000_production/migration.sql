-- Kardo üstünlük turu (ikinci tur, üretim): merkez mutfak üretimi.
-- Reçete kategorileri, onaylı reçete sürümleri, üretim hatları, üretim planı ve iş emirleri.
-- Stok hareketleri mevcut hareket defterinden geçer (yeni hareket türleri aşağıda).

ALTER TYPE "StockMovementType" ADD VALUE IF NOT EXISTS 'PRODUCTION_CONSUME';
ALTER TYPE "StockMovementType" ADD VALUE IF NOT EXISTS 'PRODUCTION_OUTPUT';
ALTER TYPE "StockMovementType" ADD VALUE IF NOT EXISTS 'PRODUCTION_REVERSAL';

-- Reçete kategorileri (işletme başına).
CREATE TABLE "stock_recipe_categories" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "stock_recipe_categories_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "stock_recipe_categories_account_id_id_key" ON "stock_recipe_categories"("account_id", "id");
CREATE UNIQUE INDEX "stock_recipe_categories_business_id_name_key" ON "stock_recipe_categories"("business_id", "name");
CREATE INDEX "stock_recipe_categories_account_id_idx" ON "stock_recipe_categories"("account_id");
ALTER TABLE "stock_recipe_categories" ADD CONSTRAINT "stock_recipe_categories_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_recipe_categories" ADD CONSTRAINT "stock_recipe_categories_business_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Reçeteye kategori ve bir partinin hazırlanma süresi (kapasite hesabı için).
ALTER TABLE "stock_recipes" ADD COLUMN "category_id" UUID;
ALTER TABLE "stock_recipes" ADD COLUMN "batch_minutes" INTEGER;
ALTER TABLE "stock_recipes" ADD CONSTRAINT "stock_recipes_batch_minutes_check" CHECK ("batch_minutes" IS NULL OR ("batch_minutes" > 0 AND "batch_minutes" <= 10080));
ALTER TABLE "stock_recipes" ADD CONSTRAINT "stock_recipes_category_fkey" FOREIGN KEY ("account_id", "category_id") REFERENCES "stock_recipe_categories"("account_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
CREATE INDEX "stock_recipes_category_id_idx" ON "stock_recipes"("category_id");

-- Reçete sürümleri: öneri (PENDING) → onay ya da ret. Onaylanan sürüm reçeteye yazılır, önceki onaylı sürüm SUPERSEDED olur.
CREATE TABLE "stock_recipe_versions" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "recipe_id" UUID NOT NULL,
    "version_no" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "yield_quantity" DECIMAL(18,4) NOT NULL,
    "batch_minutes" INTEGER,
    "lines" JSONB NOT NULL,
    "change_note" TEXT,
    "submitted_by_id" UUID,
    "submitted_by_name" TEXT NOT NULL,
    "submitted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decided_by_id" UUID,
    "decided_by_name" TEXT,
    "decided_at" TIMESTAMP(3),
    "decision_note" TEXT,
    CONSTRAINT "stock_recipe_versions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_recipe_versions_status_check" CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'SUPERSEDED')),
    CONSTRAINT "stock_recipe_versions_yield_check" CHECK ("yield_quantity" > 0)
);
CREATE UNIQUE INDEX "stock_recipe_versions_account_id_id_key" ON "stock_recipe_versions"("account_id", "id");
CREATE UNIQUE INDEX "stock_recipe_versions_recipe_id_version_no_key" ON "stock_recipe_versions"("recipe_id", "version_no");
-- Bir reçetede aynı anda tek bekleyen öneri.
CREATE UNIQUE INDEX "stock_recipe_versions_one_pending" ON "stock_recipe_versions"("recipe_id") WHERE "status" = 'PENDING';
CREATE INDEX "stock_recipe_versions_account_id_idx" ON "stock_recipe_versions"("account_id");
CREATE INDEX "stock_recipe_versions_business_id_status_idx" ON "stock_recipe_versions"("business_id", "status");
ALTER TABLE "stock_recipe_versions" ADD CONSTRAINT "stock_recipe_versions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_recipe_versions" ADD CONSTRAINT "stock_recipe_versions_recipe_fkey" FOREIGN KEY ("account_id", "recipe_id") REFERENCES "stock_recipes"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Üretim hatları (şube başına): üretim deposu ve günlük çalışma dakikası (kapasite).
CREATE TABLE "production_lines" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "daily_minutes" INTEGER NOT NULL,
    "note" TEXT,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "production_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "production_lines_daily_minutes_check" CHECK ("daily_minutes" > 0 AND "daily_minutes" <= 1440)
);
CREATE UNIQUE INDEX "production_lines_account_id_id_key" ON "production_lines"("account_id", "id");
CREATE UNIQUE INDEX "production_lines_branch_id_name_key" ON "production_lines"("branch_id", "name");
CREATE INDEX "production_lines_account_id_idx" ON "production_lines"("account_id");
ALTER TABLE "production_lines" ADD CONSTRAINT "production_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "production_lines" ADD CONSTRAINT "production_lines_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "production_lines" ADD CONSTRAINT "production_lines_warehouse_fkey" FOREIGN KEY ("account_id", "warehouse_id") REFERENCES "stock_warehouses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Üretim planı: taslakken düzenlenir; kilitlenince iş emirleri açılır.
CREATE TABLE "production_plans" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "note" TEXT,
    "locked_by_id" UUID,
    "locked_by_name" TEXT,
    "locked_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "production_plans_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "production_plans_status_check" CHECK ("status" IN ('DRAFT', 'LOCKED')),
    CONSTRAINT "production_plans_dates_check" CHECK ("end_date" >= "start_date" AND "end_date" - "start_date" <= 62)
);
CREATE UNIQUE INDEX "production_plans_account_id_id_key" ON "production_plans"("account_id", "id");
CREATE INDEX "production_plans_account_id_idx" ON "production_plans"("account_id");
CREATE INDEX "production_plans_branch_id_start_date_idx" ON "production_plans"("branch_id", "start_date");
ALTER TABLE "production_plans" ADD CONSTRAINT "production_plans_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "production_plans" ADD CONSTRAINT "production_plans_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "production_plans" ADD CONSTRAINT "production_plans_warehouse_fkey" FOREIGN KEY ("account_id", "warehouse_id") REFERENCES "stock_warehouses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "production_plan_items" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "recipe_id" UUID NOT NULL,
    "line_id" UUID,
    "planned_date" DATE NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "production_plan_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "production_plan_items_quantity_check" CHECK ("quantity" > 0)
);
CREATE UNIQUE INDEX "production_plan_items_account_id_id_key" ON "production_plan_items"("account_id", "id");
CREATE INDEX "production_plan_items_account_id_idx" ON "production_plan_items"("account_id");
CREATE INDEX "production_plan_items_plan_id_idx" ON "production_plan_items"("plan_id");
ALTER TABLE "production_plan_items" ADD CONSTRAINT "production_plan_items_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "production_plan_items" ADD CONSTRAINT "production_plan_items_plan_fkey" FOREIGN KEY ("account_id", "plan_id") REFERENCES "production_plans"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "production_plan_items" ADD CONSTRAINT "production_plan_items_recipe_fkey" FOREIGN KEY ("account_id", "recipe_id") REFERENCES "stock_recipes"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "production_plan_items" ADD CONSTRAINT "production_plan_items_line_fkey" FOREIGN KEY ("account_id", "line_id") REFERENCES "production_lines"("account_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- İş emri: reçetenin açıldığı andaki içeriği (recipe_snapshot) saklanır; sonradan reçete değişse de iş emri aynı malzemeyi düşer.
CREATE TABLE "production_work_orders" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "no" INTEGER NOT NULL,
    "recipe_id" UUID NOT NULL,
    "recipe_version_no" INTEGER,
    "recipe_snapshot" JSONB NOT NULL,
    "product_id" UUID NOT NULL,
    "line_id" UUID,
    "plan_id" UUID,
    "plan_item_id" UUID,
    "source_warehouse_id" UUID NOT NULL,
    "output_warehouse_id" UUID NOT NULL,
    "planned_date" DATE NOT NULL,
    "planned_quantity" DECIMAL(18,4) NOT NULL,
    "produced_quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "total_cost" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "cost_incomplete" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "lot_no" TEXT,
    "expiry_date" DATE,
    "note" TEXT,
    "started_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "closed_reason" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "production_work_orders_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "production_work_orders_status_check" CHECK ("status" IN ('PLANNED', 'IN_PROGRESS', 'PAUSED', 'COMPLETED', 'CANCELLED', 'REVERSED')),
    CONSTRAINT "production_work_orders_quantity_check" CHECK ("planned_quantity" > 0 AND "produced_quantity" >= 0)
);
CREATE UNIQUE INDEX "production_work_orders_account_id_id_key" ON "production_work_orders"("account_id", "id");
CREATE UNIQUE INDEX "production_work_orders_business_id_no_key" ON "production_work_orders"("business_id", "no");
CREATE INDEX "production_work_orders_account_id_idx" ON "production_work_orders"("account_id");
CREATE INDEX "production_work_orders_branch_id_planned_date_idx" ON "production_work_orders"("branch_id", "planned_date");
CREATE INDEX "production_work_orders_plan_id_idx" ON "production_work_orders"("plan_id");
ALTER TABLE "production_work_orders" ADD CONSTRAINT "production_work_orders_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "production_work_orders" ADD CONSTRAINT "production_work_orders_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "production_work_orders" ADD CONSTRAINT "production_work_orders_recipe_fkey" FOREIGN KEY ("account_id", "recipe_id") REFERENCES "stock_recipes"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "production_work_orders" ADD CONSTRAINT "production_work_orders_product_fkey" FOREIGN KEY ("account_id", "product_id") REFERENCES "stock_products"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "production_work_orders" ADD CONSTRAINT "production_work_orders_line_fkey" FOREIGN KEY ("account_id", "line_id") REFERENCES "production_lines"("account_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "production_work_orders" ADD CONSTRAINT "production_work_orders_plan_fkey" FOREIGN KEY ("account_id", "plan_id") REFERENCES "production_plans"("account_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;
ALTER TABLE "production_work_orders" ADD CONSTRAINT "production_work_orders_source_wh_fkey" FOREIGN KEY ("account_id", "source_warehouse_id") REFERENCES "stock_warehouses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "production_work_orders" ADD CONSTRAINT "production_work_orders_output_wh_fkey" FOREIGN KEY ("account_id", "output_warehouse_id") REFERENCES "stock_warehouses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- İş emri olayları (başlat, kaydet, durdur, tamamla, geri al, iptal): yalnız eklenir.
CREATE TABLE "production_work_order_events" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "work_order_id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "quantity" DECIMAL(18,4),
    "cost" DECIMAL(18,6),
    "business_date" DATE,
    "note" TEXT,
    "by_id" UUID,
    "by_name" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "production_work_order_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "production_work_order_events_type_check" CHECK ("type" IN ('CREATE', 'START', 'RECORD', 'STOP', 'COMPLETE', 'REVERSE', 'CANCEL'))
);
CREATE INDEX "production_work_order_events_account_id_idx" ON "production_work_order_events"("account_id");
CREATE INDEX "production_work_order_events_work_order_id_idx" ON "production_work_order_events"("work_order_id", "at");
ALTER TABLE "production_work_order_events" ADD CONSTRAINT "production_work_order_events_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "production_work_order_events" ADD CONSTRAINT "production_work_order_events_wo_fkey" FOREIGN KEY ("account_id", "work_order_id") REFERENCES "production_work_orders"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "stock_recipe_categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_recipe_categories" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_recipe_categories"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_recipe_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_recipe_versions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_recipe_versions"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "production_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "production_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "production_lines"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "production_plans" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "production_plans" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "production_plans"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "production_plan_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "production_plan_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "production_plan_items"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "production_work_orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "production_work_orders" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "production_work_orders"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "production_work_order_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "production_work_order_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "production_work_order_events"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
