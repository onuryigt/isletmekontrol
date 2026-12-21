-- Kardo üstünlük turu (stok): parti (lot) ve son kullanma takibi, parti geri çağırma.

ALTER TABLE "stock_products" ADD COLUMN "track_lots" BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE "stock_lots" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "lot_no" TEXT NOT NULL,
    "expiry_date" DATE,
    "received_quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "remaining" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "parent_lot_id" UUID,
    "source_type" TEXT NOT NULL,
    "source_id" UUID,
    "recall_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "stock_lots_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "stock_lot_allocations" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "lot_id" UUID NOT NULL,
    "movement_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "source_type" TEXT NOT NULL,
    "source_id" UUID,
    "quantity" DECIMAL(18,4) NOT NULL,
    "created_at" TIMESTAMP(6) NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT "stock_lot_allocations_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "stock_recalls" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "lot_no" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "responsible_user_id" UUID,
    "responsible_name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "disposition" TEXT,
    "disposed_quantity" DECIMAL(18,4),
    "opened_by_id" UUID,
    "opened_by_name" TEXT NOT NULL,
    "opened_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_by_id" UUID,
    "closed_by_name" TEXT,
    "closed_at" TIMESTAMP(3),
    "close_note" TEXT,
    CONSTRAINT "stock_recalls_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "stock_lots_account_id_id_key" ON "stock_lots"("account_id", "id");
CREATE UNIQUE INDEX "stock_lots_warehouse_id_product_id_lot_no_key" ON "stock_lots"("warehouse_id", "product_id", "lot_no");
CREATE INDEX "stock_lots_account_id_idx" ON "stock_lots"("account_id");
CREATE INDEX "stock_lots_product_id_warehouse_id_expiry_date_idx" ON "stock_lots"("product_id", "warehouse_id", "expiry_date");
CREATE INDEX "stock_lots_business_id_lot_no_idx" ON "stock_lots"("business_id", "lot_no");
CREATE INDEX "stock_lot_allocations_account_id_idx" ON "stock_lot_allocations"("account_id");
CREATE INDEX "stock_lot_allocations_lot_id_created_at_idx" ON "stock_lot_allocations"("lot_id", "created_at");
CREATE INDEX "stock_lot_allocations_source_type_source_id_product_id_warehouse_id_idx" ON "stock_lot_allocations"("source_type", "source_id", "product_id", "warehouse_id");
CREATE UNIQUE INDEX "stock_recalls_account_id_id_key" ON "stock_recalls"("account_id", "id");
CREATE INDEX "stock_recalls_account_id_idx" ON "stock_recalls"("account_id");
CREATE INDEX "stock_recalls_business_id_status_idx" ON "stock_recalls"("business_id", "status");

ALTER TABLE "stock_lots" ADD CONSTRAINT "stock_lots_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_lots" ADD CONSTRAINT "stock_lots_account_id_warehouse_id_fkey" FOREIGN KEY ("account_id", "warehouse_id") REFERENCES "stock_warehouses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_lots" ADD CONSTRAINT "stock_lots_account_id_product_id_fkey" FOREIGN KEY ("account_id", "product_id") REFERENCES "stock_products"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_lot_allocations" ADD CONSTRAINT "stock_lot_allocations_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_lot_allocations" ADD CONSTRAINT "stock_lot_allocations_account_id_lot_id_fkey" FOREIGN KEY ("account_id", "lot_id") REFERENCES "stock_lots"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_recalls" ADD CONSTRAINT "stock_recalls_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_recalls" ADD CONSTRAINT "stock_recalls_account_id_product_id_fkey" FOREIGN KEY ("account_id", "product_id") REFERENCES "stock_products"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Değer kuralları.
ALTER TABLE "stock_lots" ADD CONSTRAINT "stock_lots_values_check"
  CHECK ("remaining" >= 0 AND "received_quantity" >= 0 AND length(btrim("lot_no")) BETWEEN 1 AND 60);
ALTER TABLE "stock_lot_allocations" ADD CONSTRAINT "stock_lot_allocations_quantity_check" CHECK ("quantity" <> 0);
ALTER TABLE "stock_recalls" ADD CONSTRAINT "stock_recalls_values_check"
  CHECK ("source" IN ('SUPPLIER', 'INTERNAL', 'OFFICIAL')
    AND "status" IN ('OPEN', 'CLOSED', 'CANCELLED')
    AND ("disposition" IS NULL OR "disposition" IN ('WASTED', 'RETURNED', 'RELEASED'))
    AND ("status" = 'OPEN' OR "closed_at" IS NOT NULL));
-- Bir ürünün aynı partisi için aynı anda tek süren geri çağırma.
CREATE UNIQUE INDEX "stock_recalls_open_lot_key" ON "stock_recalls"("business_id", "product_id", "lot_no") WHERE "status" = 'OPEN';

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "stock_lots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_lots" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_lots"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_lot_allocations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_lot_allocations" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_lot_allocations"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_recalls" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_recalls" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_recalls"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
