-- 49. aşama: stok (STOCK modülü): depo, birim, ürün kartı, hareket defteri, stok girişi, zayi.

-- CreateEnum
CREATE TYPE "StockUnitFamily" AS ENUM ('WEIGHT', 'VOLUME', 'LENGTH', 'PIECE');

-- CreateEnum
CREATE TYPE "StockProductType" AS ENUM ('RAW', 'SEMI', 'FINISHED');

-- CreateEnum
CREATE TYPE "StockMovementType" AS ENUM ('OPENING', 'PURCHASE', 'PURCHASE_REVERSAL', 'WASTE', 'WASTE_REVERSAL', 'ADJUSTMENT', 'RESET', 'SALE', 'SALE_REVERSAL', 'COUNT_CORRECTION', 'TRANSFER_OUT', 'TRANSFER_IN');

-- CreateEnum
CREATE TYPE "StockRecordStatus" AS ENUM ('ACTIVE', 'CANCELLED');

-- CreateTable
CREATE TABLE "stock_units" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "abbreviation" TEXT NOT NULL,
    "family" "StockUnitFamily" NOT NULL,
    "ratio" DECIMAL(18,6) NOT NULL,
    "system_key" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

CONSTRAINT "stock_units_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_warehouses" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "is_sales" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

CONSTRAINT "stock_warehouses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_categories" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

CONSTRAINT "stock_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_products" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "type" "StockProductType" NOT NULL DEFAULT 'RAW',
    "unit_id" UUID NOT NULL,
    "display_unit_id" UUID,
    "critical_level" DECIMAL(18,4),
    "max_level" DECIMAL(18,4),
    "list_price" INTEGER,
    "brand" TEXT,
    "notes" TEXT,
    "last_cost" DECIMAL(18,6),
    "last_cost_at" DATE,
    "archived_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

CONSTRAINT "stock_products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_product_barcodes" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "barcode" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "stock_product_barcodes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_levels" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "updated_at" TIMESTAMP(3) NOT NULL,

CONSTRAINT "stock_levels_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_movements" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "type" "StockMovementType" NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "balance_after" DECIMAL(18,4) NOT NULL,
    "entered_quantity" DECIMAL(18,4) NOT NULL,
    "entered_unit_id" UUID NOT NULL,
    "unit_cost" DECIMAL(18,6),
    "business_date" DATE NOT NULL,
    "source_type" TEXT NOT NULL,
    "source_id" UUID,
    "reason_code" TEXT,
    "note" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT clock_timestamp(),

CONSTRAINT "stock_movements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_entries" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "entry_date" DATE NOT NULL,
    "supplier_name" TEXT,
    "invoice_no" TEXT,
    "note" TEXT,
    "total_amount" INTEGER NOT NULL DEFAULT 0,
    "status" "StockRecordStatus" NOT NULL DEFAULT 'ACTIVE',
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by_id" UUID,
    "cancelled_by_name" TEXT,
    "cancel_reason" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

CONSTRAINT "stock_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_entry_lines" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "brand" TEXT,
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit_id" UUID NOT NULL,
    "base_quantity" DECIMAL(18,4) NOT NULL,
    "unit_price" INTEGER,
    "line_total" INTEGER,
    "base_cost" DECIMAL(18,6),
    "previous_cost" DECIMAL(18,6),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

CONSTRAINT "stock_entry_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_waste_reasons" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "system_key" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

CONSTRAINT "stock_waste_reasons_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_wastes" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "reason_id" UUID NOT NULL,
    "waste_date" DATE NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit_id" UUID NOT NULL,
    "base_quantity" DECIMAL(18,4) NOT NULL,
    "cost_amount" INTEGER,
    "note" TEXT,
    "batch_id" UUID,
    "photo_key" TEXT,
    "photo_mime" TEXT,
    "photo_size" INTEGER,
    "status" "StockRecordStatus" NOT NULL DEFAULT 'ACTIVE',
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by_id" UUID,
    "cancelled_by_name" TEXT,
    "cancel_reason" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

CONSTRAINT "stock_wastes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "stock_units_account_id_idx" ON "stock_units"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_units_account_id_id_key" ON "stock_units"("account_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_units_account_id_system_key_key" ON "stock_units"("account_id", "system_key");

-- CreateIndex
CREATE INDEX "stock_warehouses_account_id_idx" ON "stock_warehouses"("account_id");

-- CreateIndex
CREATE INDEX "stock_warehouses_branch_id_idx" ON "stock_warehouses"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_warehouses_account_id_id_key" ON "stock_warehouses"("account_id", "id");

-- CreateIndex
CREATE INDEX "stock_categories_account_id_idx" ON "stock_categories"("account_id");

-- CreateIndex
CREATE INDEX "stock_categories_business_id_idx" ON "stock_categories"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_categories_account_id_id_key" ON "stock_categories"("account_id", "id");

-- CreateIndex
CREATE INDEX "stock_products_account_id_idx" ON "stock_products"("account_id");

-- CreateIndex
CREATE INDEX "stock_products_business_id_category_id_idx" ON "stock_products"("business_id", "category_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_products_account_id_id_key" ON "stock_products"("account_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_products_business_id_code_key" ON "stock_products"("business_id", "code");

-- CreateIndex
CREATE INDEX "stock_product_barcodes_account_id_idx" ON "stock_product_barcodes"("account_id");

-- CreateIndex
CREATE INDEX "stock_product_barcodes_product_id_idx" ON "stock_product_barcodes"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_product_barcodes_business_id_barcode_key" ON "stock_product_barcodes"("business_id", "barcode");

-- CreateIndex
CREATE INDEX "stock_levels_account_id_idx" ON "stock_levels"("account_id");

-- CreateIndex
CREATE INDEX "stock_levels_product_id_idx" ON "stock_levels"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_levels_warehouse_id_product_id_key" ON "stock_levels"("warehouse_id", "product_id");

-- CreateIndex
CREATE INDEX "stock_movements_account_id_idx" ON "stock_movements"("account_id");

-- CreateIndex
CREATE INDEX "stock_movements_product_id_warehouse_id_created_at_idx" ON "stock_movements"("product_id", "warehouse_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_movements_branch_id_created_at_idx" ON "stock_movements"("branch_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_movements_source_type_source_id_idx" ON "stock_movements"("source_type", "source_id");

-- CreateIndex
CREATE INDEX "stock_entries_account_id_idx" ON "stock_entries"("account_id");

-- CreateIndex
CREATE INDEX "stock_entries_branch_id_entry_date_idx" ON "stock_entries"("branch_id", "entry_date");

-- CreateIndex
CREATE UNIQUE INDEX "stock_entries_account_id_id_key" ON "stock_entries"("account_id", "id");

-- CreateIndex
CREATE INDEX "stock_entry_lines_account_id_idx" ON "stock_entry_lines"("account_id");

-- CreateIndex
CREATE INDEX "stock_entry_lines_entry_id_idx" ON "stock_entry_lines"("entry_id");

-- CreateIndex
CREATE INDEX "stock_entry_lines_product_id_idx" ON "stock_entry_lines"("product_id");

-- CreateIndex
CREATE INDEX "stock_waste_reasons_account_id_idx" ON "stock_waste_reasons"("account_id");

-- CreateIndex
CREATE INDEX "stock_waste_reasons_business_id_idx" ON "stock_waste_reasons"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_waste_reasons_account_id_id_key" ON "stock_waste_reasons"("account_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_waste_reasons_business_id_system_key_key" ON "stock_waste_reasons"("business_id", "system_key");

-- CreateIndex
CREATE INDEX "stock_wastes_account_id_idx" ON "stock_wastes"("account_id");

-- CreateIndex
CREATE INDEX "stock_wastes_branch_id_waste_date_idx" ON "stock_wastes"("branch_id", "waste_date");

-- CreateIndex
CREATE INDEX "stock_wastes_product_id_idx" ON "stock_wastes"("product_id");

-- AddForeignKey
ALTER TABLE "stock_units" ADD CONSTRAINT "stock_units_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_warehouses" ADD CONSTRAINT "stock_warehouses_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_warehouses" ADD CONSTRAINT "stock_warehouses_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_warehouses" ADD CONSTRAINT "stock_warehouses_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_categories" ADD CONSTRAINT "stock_categories_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_categories" ADD CONSTRAINT "stock_categories_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_products" ADD CONSTRAINT "stock_products_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_products" ADD CONSTRAINT "stock_products_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_products" ADD CONSTRAINT "stock_products_account_id_category_id_fkey" FOREIGN KEY ("account_id", "category_id") REFERENCES "stock_categories"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_products" ADD CONSTRAINT "stock_products_account_id_unit_id_fkey" FOREIGN KEY ("account_id", "unit_id") REFERENCES "stock_units"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_products" ADD CONSTRAINT "stock_products_account_id_display_unit_id_fkey" FOREIGN KEY ("account_id", "display_unit_id") REFERENCES "stock_units"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_product_barcodes" ADD CONSTRAINT "stock_product_barcodes_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_product_barcodes" ADD CONSTRAINT "stock_product_barcodes_account_id_product_id_fkey" FOREIGN KEY ("account_id", "product_id") REFERENCES "stock_products"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_account_id_warehouse_id_fkey" FOREIGN KEY ("account_id", "warehouse_id") REFERENCES "stock_warehouses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_levels" ADD CONSTRAINT "stock_levels_account_id_product_id_fkey" FOREIGN KEY ("account_id", "product_id") REFERENCES "stock_products"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_account_id_warehouse_id_fkey" FOREIGN KEY ("account_id", "warehouse_id") REFERENCES "stock_warehouses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_account_id_product_id_fkey" FOREIGN KEY ("account_id", "product_id") REFERENCES "stock_products"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_account_id_entered_unit_id_fkey" FOREIGN KEY ("account_id", "entered_unit_id") REFERENCES "stock_units"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_entries" ADD CONSTRAINT "stock_entries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_entries" ADD CONSTRAINT "stock_entries_account_id_warehouse_id_fkey" FOREIGN KEY ("account_id", "warehouse_id") REFERENCES "stock_warehouses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_entry_lines" ADD CONSTRAINT "stock_entry_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_entry_lines" ADD CONSTRAINT "stock_entry_lines_account_id_entry_id_fkey" FOREIGN KEY ("account_id", "entry_id") REFERENCES "stock_entries"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_entry_lines" ADD CONSTRAINT "stock_entry_lines_account_id_product_id_fkey" FOREIGN KEY ("account_id", "product_id") REFERENCES "stock_products"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_entry_lines" ADD CONSTRAINT "stock_entry_lines_account_id_unit_id_fkey" FOREIGN KEY ("account_id", "unit_id") REFERENCES "stock_units"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_waste_reasons" ADD CONSTRAINT "stock_waste_reasons_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_waste_reasons" ADD CONSTRAINT "stock_waste_reasons_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_wastes" ADD CONSTRAINT "stock_wastes_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_wastes" ADD CONSTRAINT "stock_wastes_account_id_warehouse_id_fkey" FOREIGN KEY ("account_id", "warehouse_id") REFERENCES "stock_warehouses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_wastes" ADD CONSTRAINT "stock_wastes_account_id_product_id_fkey" FOREIGN KEY ("account_id", "product_id") REFERENCES "stock_products"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_wastes" ADD CONSTRAINT "stock_wastes_account_id_reason_id_fkey" FOREIGN KEY ("account_id", "reason_id") REFERENCES "stock_waste_reasons"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_wastes" ADD CONSTRAINT "stock_wastes_account_id_unit_id_fkey" FOREIGN KEY ("account_id", "unit_id") REFERENCES "stock_units"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Şubede tek satış deposu (arşivlenmemişler arasında).
CREATE UNIQUE INDEX "stock_warehouses_one_sales_per_branch" ON "stock_warehouses"("branch_id") WHERE "is_sales" AND "archived_at" IS NULL;

-- Değer kuralları.
ALTER TABLE "stock_units" ADD CONSTRAINT "stock_units_ratio_check" CHECK ("ratio" > 0);
ALTER TABLE "stock_products" ADD CONSTRAINT "stock_products_values_check"
  CHECK (("critical_level" IS NULL OR "critical_level" >= 0) AND ("max_level" IS NULL OR "max_level" >= 0)
    AND ("list_price" IS NULL OR "list_price" >= 0) AND ("last_cost" IS NULL OR "last_cost" >= 0));
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_quantity_check" CHECK ("quantity" <> 0);
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_reason_check"
  CHECK ("type" NOT IN ('ADJUSTMENT', 'RESET') OR "reason_code" IS NOT NULL);
ALTER TABLE "stock_entry_lines" ADD CONSTRAINT "stock_entry_lines_values_check"
  CHECK ("quantity" > 0 AND "base_quantity" > 0 AND ("unit_price" IS NULL OR "unit_price" >= 0));
ALTER TABLE "stock_wastes" ADD CONSTRAINT "stock_wastes_values_check" CHECK ("quantity" > 0 AND "base_quantity" > 0);

-- Hesap ayrımı (bkz. ilk migration).

ALTER TABLE "stock_units" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_units" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_units"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_warehouses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_warehouses" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_warehouses"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_categories" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_categories"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_products" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_products" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_products"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_product_barcodes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_product_barcodes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_product_barcodes"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_levels" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_levels" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_levels"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_movements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_movements" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_movements"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_entries" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_entries"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_entry_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_entry_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_entry_lines"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_waste_reasons" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_waste_reasons" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_waste_reasons"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_wastes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_wastes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_wastes"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Yeni izinler mevcut rollere (bkz. 20270123000000_finance). Modül (STOCK) yeni ve
-- eski bütün hesaplarda kapalı başlar; izinler modül açılınca etkin olur.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, p.scope::"PermissionScope"
FROM "roles" r
JOIN (VALUES
  ('OWNER', 'STOCK_VIEW', 'ACCOUNT'),
  ('OWNER', 'STOCK_MANAGE', 'ACCOUNT'),
  ('OWNER', 'STOCK_ENTRY', 'ACCOUNT'),
  ('OWNER', 'STOCK_WASTE', 'ACCOUNT'),
  ('OWNER', 'STOCK_ADJUST', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'STOCK_VIEW', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'STOCK_MANAGE', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'STOCK_ENTRY', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'STOCK_WASTE', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'STOCK_ADJUST', 'BUSINESS'),
  ('BRANCH_MANAGER', 'STOCK_VIEW', 'BRANCH'),
  ('BRANCH_MANAGER', 'STOCK_ENTRY', 'BRANCH'),
  ('BRANCH_MANAGER', 'STOCK_WASTE', 'BRANCH'),
  ('SHIFT_LEAD', 'STOCK_WASTE', 'BRANCH')
) AS p(template, permission, scope)
  ON (p.template = 'OWNER' AND r."is_owner") OR (p.template <> 'OWNER' AND r."template_key" = p.template)
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
