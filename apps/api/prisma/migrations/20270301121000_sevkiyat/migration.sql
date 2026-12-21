-- Kardo üstünlük turu (sevkiyat): şubeden ürün talebi, satır satır teslim alma,
-- teslim farkı (eksik, fazla, hasarlı) ve fark fotoğrafı.

ALTER TABLE "stock_products" ADD COLUMN "requestable" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "stock_transfers" ADD COLUMN "has_difference" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "stock_transfers" ADD COLUMN "shortage_action" TEXT;
ALTER TABLE "stock_transfers" ADD COLUMN "receive_note" TEXT;
ALTER TABLE "stock_transfers" ADD CONSTRAINT "stock_transfers_shortage_action_check"
  CHECK ("shortage_action" IS NULL OR "shortage_action" IN ('RETURN_TO_SOURCE', 'WRITE_OFF'));

ALTER TABLE "stock_transfer_lines" ADD COLUMN "received_quantity" DECIMAL(18,4);
ALTER TABLE "stock_transfer_lines" ADD COLUMN "damaged_quantity" DECIMAL(18,4);
ALTER TABLE "stock_transfer_lines" ADD COLUMN "difference_reason" TEXT;
ALTER TABLE "stock_transfer_lines" ADD COLUMN "difference_note" TEXT;
ALTER TABLE "stock_transfer_lines" ADD CONSTRAINT "stock_transfer_lines_receive_check"
  CHECK (("received_quantity" IS NULL OR "received_quantity" >= 0)
    AND ("damaged_quantity" IS NULL OR ("damaged_quantity" >= 0 AND "damaged_quantity" <= COALESCE("received_quantity", "quantity")))
    AND ("difference_reason" IS NULL OR "difference_reason" IN ('SHORT', 'OVER', 'DAMAGED', 'WRONG_ITEM', 'OTHER')));

CREATE TABLE "stock_transfer_photos" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "transfer_id" UUID NOT NULL,
    "line_id" UUID,
    "photo_key" TEXT NOT NULL,
    "photo_mime" TEXT NOT NULL,
    "photo_size" INTEGER NOT NULL,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "stock_transfer_photos_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "stock_product_requests" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "document_no" TEXT NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "supply_business_id" UUID NOT NULL,
    "supply_branch_id" UUID NOT NULL,
    "supply_warehouse_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "needed_date" DATE,
    "note" TEXT,
    "requested_by_id" UUID,
    "requested_by_name" TEXT NOT NULL,
    "decided_at" TIMESTAMP(3),
    "decided_by_name" TEXT,
    "decision_note" TEXT,
    "transfer_id" UUID,
    "merged_into_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "stock_product_requests_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "stock_product_request_lines" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "approved_quantity" DECIMAL(18,4),
    "note" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "stock_product_request_lines_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "stock_transfer_photos_account_id_idx" ON "stock_transfer_photos"("account_id");
CREATE INDEX "stock_transfer_photos_transfer_id_idx" ON "stock_transfer_photos"("transfer_id");
CREATE UNIQUE INDEX "stock_product_requests_account_id_id_key" ON "stock_product_requests"("account_id", "id");
CREATE INDEX "stock_product_requests_account_id_idx" ON "stock_product_requests"("account_id");
CREATE INDEX "stock_product_requests_branch_id_created_at_idx" ON "stock_product_requests"("branch_id", "created_at");
CREATE INDEX "stock_product_requests_supply_branch_id_status_idx" ON "stock_product_requests"("supply_branch_id", "status");
CREATE INDEX "stock_product_requests_transfer_id_idx" ON "stock_product_requests"("transfer_id");
CREATE INDEX "stock_product_request_lines_account_id_idx" ON "stock_product_request_lines"("account_id");
CREATE INDEX "stock_product_request_lines_request_id_idx" ON "stock_product_request_lines"("request_id");
CREATE INDEX "stock_product_request_lines_product_id_idx" ON "stock_product_request_lines"("product_id");
CREATE UNIQUE INDEX "stock_product_requests_document_no_key" ON "stock_product_requests"("account_id", "document_no");

ALTER TABLE "stock_transfer_photos" ADD CONSTRAINT "stock_transfer_photos_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_transfer_photos" ADD CONSTRAINT "stock_transfer_photos_transfer_fkey" FOREIGN KEY ("account_id", "transfer_id") REFERENCES "stock_transfers"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_transfer_photos" ADD CONSTRAINT "stock_transfer_photos_line_fkey" FOREIGN KEY ("line_id") REFERENCES "stock_transfer_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "stock_product_requests" ADD CONSTRAINT "stock_product_requests_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_product_requests" ADD CONSTRAINT "stock_product_requests_warehouse_fkey" FOREIGN KEY ("account_id", "warehouse_id") REFERENCES "stock_warehouses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_product_requests" ADD CONSTRAINT "stock_product_requests_supply_warehouse_fkey" FOREIGN KEY ("account_id", "supply_warehouse_id") REFERENCES "stock_warehouses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_product_requests" ADD CONSTRAINT "stock_product_requests_transfer_fkey" FOREIGN KEY ("account_id", "transfer_id") REFERENCES "stock_transfers"("account_id", "id") ON DELETE SET NULL ("transfer_id") ON UPDATE CASCADE;
ALTER TABLE "stock_product_requests" ADD CONSTRAINT "stock_product_requests_merged_into_fkey" FOREIGN KEY ("account_id", "merged_into_id") REFERENCES "stock_product_requests"("account_id", "id") ON DELETE SET NULL ("merged_into_id") ON UPDATE CASCADE;
ALTER TABLE "stock_product_request_lines" ADD CONSTRAINT "stock_product_request_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_product_request_lines" ADD CONSTRAINT "stock_product_request_lines_request_fkey" FOREIGN KEY ("account_id", "request_id") REFERENCES "stock_product_requests"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_product_request_lines" ADD CONSTRAINT "stock_product_request_lines_product_fkey" FOREIGN KEY ("account_id", "product_id") REFERENCES "stock_products"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_product_request_lines" ADD CONSTRAINT "stock_product_request_lines_unit_fkey" FOREIGN KEY ("account_id", "unit_id") REFERENCES "stock_units"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Değer kuralları.
ALTER TABLE "stock_product_requests" ADD CONSTRAINT "stock_product_requests_values_check"
  CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'SHIPPED')
    AND ("status" <> 'SHIPPED' OR "transfer_id" IS NOT NULL)
    AND "warehouse_id" <> "supply_warehouse_id");
ALTER TABLE "stock_product_request_lines" ADD CONSTRAINT "stock_product_request_lines_values_check"
  CHECK ("quantity" > 0 AND ("approved_quantity" IS NULL OR "approved_quantity" >= 0));

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "stock_transfer_photos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_transfer_photos" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_transfer_photos"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_product_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_product_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_product_requests"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_product_request_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_product_request_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_product_request_lines"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Var olan hesapların hazır rollerine ürün talebi izni.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, p.scope::"PermissionScope"
FROM "roles" r
JOIN (VALUES
  ('OWNER', 'STOCK_REQUEST', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'STOCK_REQUEST', 'BUSINESS'),
  ('BRANCH_MANAGER', 'STOCK_REQUEST', 'BRANCH'),
  ('SHIFT_LEAD', 'STOCK_REQUEST', 'BRANCH')
) AS p(template, permission, scope)
  ON (p.template = 'OWNER' AND r."is_owner") OR (p.template <> 'OWNER' AND r."template_key" = p.template)
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
