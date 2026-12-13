-- 50. aşama: stok 2 (STOCK modülü): reçete, satıştan düşüm, maliyet geçmişi, onaylı envanter sayımı, depo transferi.

-- CreateEnum
CREATE TYPE "StockRecipeKind" AS ENUM ('MENU', 'SEMI');

-- CreateEnum
CREATE TYPE "StockCountStatus" AS ENUM ('OPEN', 'SUBMITTED', 'APPROVED');

-- CreateEnum
CREATE TYPE "StockTransferStatus" AS ENUM ('IN_TRANSIT', 'RECEIVED', 'CANCELLED');

-- AlterEnum
ALTER TYPE "StockMovementType" ADD VALUE 'TRANSFER_REVERSAL';

-- AlterTable
ALTER TABLE "ledger_invoices" ADD COLUMN     "stock_transfer_id" UUID,
ADD COLUMN     "stock_warehouse_id" UUID;

-- AlterTable
ALTER TABLE "ledger_invoice_lines" ADD COLUMN     "stock_product_id" UUID,
ADD COLUMN     "stock_unit_id" UUID;

-- AlterTable
ALTER TABLE "stock_entries" ADD COLUMN     "invoice_id" UUID,
ADD COLUMN     "supplier_id" UUID;

-- CreateTable
CREATE TABLE "stock_settings" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "sale_deduction" BOOLEAN NOT NULL DEFAULT false,
    "allow_negative" BOOLEAN NOT NULL DEFAULT true,
    "restock_returns" BOOLEAN NOT NULL DEFAULT false,
    "deduct_since" DATE,
    "updated_by_id" UUID,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_recipes" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "kind" "StockRecipeKind" NOT NULL,
    "product_key" TEXT,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "stock_product_id" UUID,
    "yield_quantity" DECIMAL(18,4) NOT NULL DEFAULT 1,
    "explode_on_sale" BOOLEAN NOT NULL DEFAULT true,
    "sale_price" INTEGER,
    "ignored" BOOLEAN NOT NULL DEFAULT false,
    "note" TEXT,
    "archived_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_recipes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_recipe_groups" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "recipe_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "required" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_recipe_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_recipe_options" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "recipe_id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sale_key" TEXT,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "extra_price" INTEGER NOT NULL DEFAULT 0,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_recipe_options_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_recipe_lines" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "recipe_id" UUID NOT NULL,
    "option_id" UUID,
    "product_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit_id" UUID NOT NULL,
    "base_quantity" DECIMAL(18,6) NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_recipe_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_recipe_costs" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "recipe_id" UUID NOT NULL,
    "cost" INTEGER NOT NULL,
    "cost_min" INTEGER NOT NULL,
    "cost_max" INTEGER NOT NULL,
    "sale_price" INTEGER,
    "incomplete" BOOLEAN NOT NULL DEFAULT false,
    "reason" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_recipe_costs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_cost_records" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "unit_cost" DECIMAL(18,6) NOT NULL,
    "previous_cost" DECIMAL(18,6),
    "effective_date" DATE NOT NULL,
    "source" TEXT NOT NULL,
    "source_id" UUID,
    "status" "StockRecordStatus" NOT NULL DEFAULT 'ACTIVE',
    "note" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_cost_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_sale_syncs" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "sale_id" UUID NOT NULL,
    "warehouse_id" UUID,
    "business_date" DATE NOT NULL,
    "receipt_no" TEXT,
    "status" TEXT NOT NULL,
    "content_hash" TEXT NOT NULL,
    "lines" JSONB NOT NULL DEFAULT '[]',
    "missing_count" INTEGER NOT NULL DEFAULT 0,
    "insufficient_count" INTEGER NOT NULL DEFAULT 0,
    "synced_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_sale_syncs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_counts" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "count_date" DATE NOT NULL,
    "status" "StockCountStatus" NOT NULL DEFAULT 'OPEN',
    "category_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "note" TEXT,
    "snapshot_at" TIMESTAMP(3),
    "diff_amount" INTEGER,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "submitted_at" TIMESTAMP(3),
    "submitted_by_name" TEXT,
    "approved_at" TIMESTAMP(3),
    "approved_by_id" UUID,
    "approved_by_name" TEXT,
    "reopened_at" TIMESTAMP(3),
    "reopened_by_name" TEXT,
    "reopen_reason" TEXT,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_counts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_count_lines" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "count_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "counted_quantity" DECIMAL(18,4),
    "entered_quantity" DECIMAL(18,4),
    "entered_unit_id" UUID,
    "out_of_stock" BOOLEAN NOT NULL DEFAULT false,
    "counted_at" TIMESTAMP(3),
    "counted_by_name" TEXT,
    "approved" BOOLEAN NOT NULL DEFAULT false,
    "expected_quantity" DECIMAL(18,4),
    "unit_cost" DECIMAL(18,6),
    "correction" DECIMAL(18,4),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_count_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_transfers" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "document_no" TEXT NOT NULL,
    "source_business_id" UUID NOT NULL,
    "source_branch_id" UUID NOT NULL,
    "source_warehouse_id" UUID NOT NULL,
    "target_business_id" UUID NOT NULL,
    "target_branch_id" UUID NOT NULL,
    "target_warehouse_id" UUID NOT NULL,
    "transfer_date" DATE NOT NULL,
    "status" "StockTransferStatus" NOT NULL DEFAULT 'IN_TRANSIT',
    "note" TEXT,
    "invoiced" BOOLEAN NOT NULL DEFAULT false,
    "vat_rate" INTEGER NOT NULL DEFAULT 0,
    "total_amount" INTEGER NOT NULL DEFAULT 0,
    "sent_by_id" UUID,
    "sent_by_name" TEXT NOT NULL,
    "received_at" TIMESTAMP(3),
    "received_by_name" TEXT,
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by_name" TEXT,
    "cancel_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "stock_transfers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "stock_transfer_lines" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "transfer_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "target_product_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit_id" UUID NOT NULL,
    "base_quantity" DECIMAL(18,4) NOT NULL,
    "target_quantity" DECIMAL(18,4) NOT NULL,
    "unit_price" INTEGER NOT NULL,
    "discount_bp" INTEGER NOT NULL DEFAULT 0,
    "line_total" INTEGER NOT NULL,
    "base_cost" DECIMAL(18,6),
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_transfer_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "stock_settings_business_id_key" ON "stock_settings"("business_id");

-- CreateIndex
CREATE INDEX "stock_settings_account_id_idx" ON "stock_settings"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_recipes_stock_product_id_key" ON "stock_recipes"("stock_product_id");

-- CreateIndex
CREATE INDEX "stock_recipes_account_id_idx" ON "stock_recipes"("account_id");

-- CreateIndex
CREATE INDEX "stock_recipes_business_id_kind_idx" ON "stock_recipes"("business_id", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "stock_recipes_account_id_id_key" ON "stock_recipes"("account_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_recipes_business_id_product_key_key" ON "stock_recipes"("business_id", "product_key");

-- CreateIndex
CREATE INDEX "stock_recipe_groups_account_id_idx" ON "stock_recipe_groups"("account_id");

-- CreateIndex
CREATE INDEX "stock_recipe_groups_recipe_id_idx" ON "stock_recipe_groups"("recipe_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_recipe_groups_account_id_id_key" ON "stock_recipe_groups"("account_id", "id");

-- CreateIndex
CREATE INDEX "stock_recipe_options_account_id_idx" ON "stock_recipe_options"("account_id");

-- CreateIndex
CREATE INDEX "stock_recipe_options_recipe_id_idx" ON "stock_recipe_options"("recipe_id");

-- CreateIndex
CREATE INDEX "stock_recipe_options_sale_key_idx" ON "stock_recipe_options"("sale_key");

-- CreateIndex
CREATE UNIQUE INDEX "stock_recipe_options_account_id_id_key" ON "stock_recipe_options"("account_id", "id");

-- CreateIndex
CREATE INDEX "stock_recipe_lines_account_id_idx" ON "stock_recipe_lines"("account_id");

-- CreateIndex
CREATE INDEX "stock_recipe_lines_recipe_id_idx" ON "stock_recipe_lines"("recipe_id");

-- CreateIndex
CREATE INDEX "stock_recipe_lines_product_id_idx" ON "stock_recipe_lines"("product_id");

-- CreateIndex
CREATE INDEX "stock_recipe_costs_account_id_idx" ON "stock_recipe_costs"("account_id");

-- CreateIndex
CREATE INDEX "stock_recipe_costs_recipe_id_created_at_idx" ON "stock_recipe_costs"("recipe_id", "created_at");

-- CreateIndex
CREATE INDEX "stock_cost_records_account_id_idx" ON "stock_cost_records"("account_id");

-- CreateIndex
CREATE INDEX "stock_cost_records_product_id_effective_date_idx" ON "stock_cost_records"("product_id", "effective_date");

-- CreateIndex
CREATE INDEX "stock_cost_records_source_source_id_idx" ON "stock_cost_records"("source", "source_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_sale_syncs_sale_id_key" ON "stock_sale_syncs"("sale_id");

-- CreateIndex
CREATE INDEX "stock_sale_syncs_account_id_idx" ON "stock_sale_syncs"("account_id");

-- CreateIndex
CREATE INDEX "stock_sale_syncs_branch_id_business_date_idx" ON "stock_sale_syncs"("branch_id", "business_date");

-- CreateIndex
CREATE INDEX "stock_sale_syncs_business_id_status_idx" ON "stock_sale_syncs"("business_id", "status");

-- CreateIndex
CREATE INDEX "stock_counts_account_id_idx" ON "stock_counts"("account_id");

-- CreateIndex
CREATE INDEX "stock_counts_branch_id_count_date_idx" ON "stock_counts"("branch_id", "count_date");

-- CreateIndex
CREATE INDEX "stock_counts_warehouse_id_count_date_idx" ON "stock_counts"("warehouse_id", "count_date");

-- CreateIndex
CREATE UNIQUE INDEX "stock_counts_account_id_id_key" ON "stock_counts"("account_id", "id");

-- CreateIndex
CREATE INDEX "stock_count_lines_account_id_idx" ON "stock_count_lines"("account_id");

-- CreateIndex
CREATE INDEX "stock_count_lines_product_id_idx" ON "stock_count_lines"("product_id");

-- CreateIndex
CREATE UNIQUE INDEX "stock_count_lines_count_id_product_id_key" ON "stock_count_lines"("count_id", "product_id");

-- CreateIndex
CREATE INDEX "stock_transfers_account_id_idx" ON "stock_transfers"("account_id");

-- CreateIndex
CREATE INDEX "stock_transfers_source_branch_id_transfer_date_idx" ON "stock_transfers"("source_branch_id", "transfer_date");

-- CreateIndex
CREATE INDEX "stock_transfers_target_branch_id_transfer_date_idx" ON "stock_transfers"("target_branch_id", "transfer_date");

-- CreateIndex
CREATE UNIQUE INDEX "stock_transfers_account_id_id_key" ON "stock_transfers"("account_id", "id");

-- CreateIndex
CREATE INDEX "stock_transfer_lines_account_id_idx" ON "stock_transfer_lines"("account_id");

-- CreateIndex
CREATE INDEX "stock_transfer_lines_transfer_id_idx" ON "stock_transfer_lines"("transfer_id");

-- CreateIndex
CREATE INDEX "stock_transfer_lines_product_id_idx" ON "stock_transfer_lines"("product_id");

-- AddForeignKey
ALTER TABLE "stock_settings" ADD CONSTRAINT "stock_settings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_recipes" ADD CONSTRAINT "stock_recipes_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_recipes" ADD CONSTRAINT "stock_recipes_stock_product_id_fkey" FOREIGN KEY ("stock_product_id") REFERENCES "stock_products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_recipe_groups" ADD CONSTRAINT "stock_recipe_groups_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_recipe_groups" ADD CONSTRAINT "stock_recipe_groups_account_id_recipe_id_fkey" FOREIGN KEY ("account_id", "recipe_id") REFERENCES "stock_recipes"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_recipe_options" ADD CONSTRAINT "stock_recipe_options_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_recipe_options" ADD CONSTRAINT "stock_recipe_options_account_id_recipe_id_fkey" FOREIGN KEY ("account_id", "recipe_id") REFERENCES "stock_recipes"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_recipe_options" ADD CONSTRAINT "stock_recipe_options_account_id_group_id_fkey" FOREIGN KEY ("account_id", "group_id") REFERENCES "stock_recipe_groups"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_recipe_lines" ADD CONSTRAINT "stock_recipe_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_recipe_lines" ADD CONSTRAINT "stock_recipe_lines_account_id_recipe_id_fkey" FOREIGN KEY ("account_id", "recipe_id") REFERENCES "stock_recipes"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_recipe_lines" ADD CONSTRAINT "stock_recipe_lines_account_id_option_id_fkey" FOREIGN KEY ("account_id", "option_id") REFERENCES "stock_recipe_options"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_recipe_lines" ADD CONSTRAINT "stock_recipe_lines_account_id_product_id_fkey" FOREIGN KEY ("account_id", "product_id") REFERENCES "stock_products"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_recipe_lines" ADD CONSTRAINT "stock_recipe_lines_account_id_unit_id_fkey" FOREIGN KEY ("account_id", "unit_id") REFERENCES "stock_units"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_recipe_costs" ADD CONSTRAINT "stock_recipe_costs_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_recipe_costs" ADD CONSTRAINT "stock_recipe_costs_account_id_recipe_id_fkey" FOREIGN KEY ("account_id", "recipe_id") REFERENCES "stock_recipes"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_cost_records" ADD CONSTRAINT "stock_cost_records_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_cost_records" ADD CONSTRAINT "stock_cost_records_account_id_product_id_fkey" FOREIGN KEY ("account_id", "product_id") REFERENCES "stock_products"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_sale_syncs" ADD CONSTRAINT "stock_sale_syncs_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_counts" ADD CONSTRAINT "stock_counts_account_id_warehouse_id_fkey" FOREIGN KEY ("account_id", "warehouse_id") REFERENCES "stock_warehouses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_account_id_count_id_fkey" FOREIGN KEY ("account_id", "count_id") REFERENCES "stock_counts"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_account_id_product_id_fkey" FOREIGN KEY ("account_id", "product_id") REFERENCES "stock_products"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_account_id_source_warehouse_id_fkey" FOREIGN KEY ("account_id", "source_warehouse_id") REFERENCES "stock_warehouses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_account_id_target_warehouse_id_fkey" FOREIGN KEY ("account_id", "target_warehouse_id") REFERENCES "stock_warehouses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_account_id_transfer_id_fkey" FOREIGN KEY ("account_id", "transfer_id") REFERENCES "stock_transfers"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_account_id_product_id_fkey" FOREIGN KEY ("account_id", "product_id") REFERENCES "stock_products"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_account_id_target_product_id_fkey" FOREIGN KEY ("account_id", "target_product_id") REFERENCES "stock_products"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_account_id_unit_id_fkey" FOREIGN KEY ("account_id", "unit_id") REFERENCES "stock_units"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Değer kuralları.
ALTER TABLE "stock_recipes" ADD CONSTRAINT "stock_recipes_kind_check"
  CHECK (("kind" = 'MENU' AND "product_key" IS NOT NULL AND "stock_product_id" IS NULL)
      OR ("kind" = 'SEMI' AND "stock_product_id" IS NOT NULL AND "product_key" IS NULL));
ALTER TABLE "stock_recipes" ADD CONSTRAINT "stock_recipes_values_check"
  CHECK ("yield_quantity" > 0 AND ("sale_price" IS NULL OR "sale_price" >= 0));
ALTER TABLE "stock_recipe_lines" ADD CONSTRAINT "stock_recipe_lines_values_check" CHECK ("quantity" > 0 AND "base_quantity" > 0);
ALTER TABLE "stock_recipe_options" ADD CONSTRAINT "stock_recipe_options_values_check" CHECK ("extra_price" >= 0);
ALTER TABLE "stock_cost_records" ADD CONSTRAINT "stock_cost_records_values_check" CHECK ("unit_cost" >= 0);
ALTER TABLE "stock_count_lines" ADD CONSTRAINT "stock_count_lines_values_check" CHECK ("counted_quantity" IS NULL OR "counted_quantity" >= 0);
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_values_check"
  CHECK ("source_warehouse_id" <> "target_warehouse_id" AND "vat_rate" BETWEEN 0 AND 100 AND "total_amount" >= 0);
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_values_check"
  CHECK ("quantity" > 0 AND "base_quantity" > 0 AND "target_quantity" > 0 AND "unit_price" >= 0 AND "discount_bp" BETWEEN 0 AND 10000 AND "line_total" >= 0);

-- Bir depoda bir günde tek (arşivlenmemiş) sayım kartı.
CREATE UNIQUE INDEX "stock_counts_warehouse_day_key" ON "stock_counts" ("warehouse_id", "count_date") WHERE "archived_at" IS NULL;
-- Transfer belge numarası hesapta tekildir.
CREATE UNIQUE INDEX "stock_transfers_document_no_key" ON "stock_transfers" ("account_id", "document_no");
CREATE INDEX "stock_entries_invoice_id_idx" ON "stock_entries" ("invoice_id");
CREATE INDEX "ledger_invoices_stock_transfer_id_idx" ON "ledger_invoices" ("stock_transfer_id");

-- Hesap ayrımı (bkz. ilk migration).

ALTER TABLE "stock_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_settings"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_recipes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_recipes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_recipes"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_recipe_groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_recipe_groups" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_recipe_groups"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_recipe_options" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_recipe_options" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_recipe_options"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_recipe_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_recipe_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_recipe_lines"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_recipe_costs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_recipe_costs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_recipe_costs"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_cost_records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_cost_records" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_cost_records"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_sale_syncs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_sale_syncs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_sale_syncs"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_counts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_counts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_counts"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_count_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_count_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_count_lines"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_transfers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_transfers" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_transfers"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_transfer_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_transfer_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_transfer_lines"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Var olan hesapların hazır rollerine yeni stok izinleri.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, p.scope::"PermissionScope"
FROM "roles" r
JOIN (VALUES
  ('OWNER', 'STOCK_COUNT', 'ACCOUNT'),
  ('OWNER', 'STOCK_TRANSFER', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'STOCK_COUNT', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'STOCK_TRANSFER', 'BUSINESS'),
  ('BRANCH_MANAGER', 'STOCK_COUNT', 'BRANCH'),
  ('BRANCH_MANAGER', 'STOCK_TRANSFER', 'BRANCH'),
  ('SHIFT_LEAD', 'STOCK_COUNT', 'BRANCH')
) AS p(template, permission, scope)
  ON (p.template = 'OWNER' AND r."is_owner") OR (p.template <> 'OWNER' AND r."template_key" = p.template)
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
