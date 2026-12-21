-- s-stok: satın alma eşleme koruması ve ürün talebinde kısmi sevk.

-- (1) Eşlemesi kaldırılan faturanın stok koruması: fatura teslim alınmış bir
-- siparişle eşliyken mal teslimle stoğa girmişti. Eşleme kaldırılıp fatura
-- yeniden onaylanırsa mal ikinci kez girmez (koruma kaldırılana dek).
CREATE TABLE "purchase_invoice_stock_guards" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "reason" TEXT NOT NULL,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "purchase_invoice_stock_guards_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "purchase_invoice_stock_guards_account_id_id_key" ON "purchase_invoice_stock_guards"("account_id", "id");
CREATE UNIQUE INDEX "purchase_invoice_stock_guards_invoice_id_key" ON "purchase_invoice_stock_guards"("invoice_id");
CREATE INDEX "purchase_invoice_stock_guards_account_id_idx" ON "purchase_invoice_stock_guards"("account_id");
CREATE INDEX "purchase_invoice_stock_guards_order_id_idx" ON "purchase_invoice_stock_guards"("order_id");
ALTER TABLE "purchase_invoice_stock_guards" ADD CONSTRAINT "purchase_invoice_stock_guards_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_invoice_stock_guards" ADD CONSTRAINT "purchase_invoice_stock_guards_order_fkey" FOREIGN KEY ("account_id", "order_id") REFERENCES "purchase_orders"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_invoice_stock_guards" ADD CONSTRAINT "purchase_invoice_stock_guards_invoice_fkey" FOREIGN KEY ("account_id", "invoice_id") REFERENCES "ledger_invoices"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "purchase_invoice_stock_guards" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "purchase_invoice_stock_guards" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "purchase_invoice_stock_guards"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- (2) Ürün talebinde kısmi sevk: satırda sevk edilen miktar (satırın birimiyle)
-- ve her sevkin transferi. Talep durumu PARTIAL: bir kısmı sevk edildi.
ALTER TABLE "stock_product_request_lines" ADD COLUMN "shipped_quantity" DECIMAL(18,4) NOT NULL DEFAULT 0;
ALTER TABLE "stock_product_request_lines" ADD CONSTRAINT "stock_product_request_lines_shipped_check" CHECK ("shipped_quantity" >= 0);

-- Daha önce tam sevk edilmiş taleplerin satırları: sevk edilen = onaylanan.
UPDATE "stock_product_request_lines" l SET "shipped_quantity" = COALESCE(l."approved_quantity", l."quantity")
FROM "stock_product_requests" r WHERE r."id" = l."request_id" AND r."status" = 'SHIPPED';

ALTER TABLE "stock_product_requests" DROP CONSTRAINT "stock_product_requests_values_check";
ALTER TABLE "stock_product_requests" ADD CONSTRAINT "stock_product_requests_values_check"
  CHECK ("status" IN ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED', 'SHIPPED', 'PARTIAL')
    AND ("status" NOT IN ('SHIPPED', 'PARTIAL') OR "transfer_id" IS NOT NULL)
    AND "warehouse_id" <> "supply_warehouse_id");

CREATE TABLE "stock_product_request_shipments" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "transfer_id" UUID NOT NULL,
    -- [{ "lineId": uuid, "quantity": "sayı (satırın birimiyle)" }]
    "lines" JSONB NOT NULL,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "stock_product_request_shipments_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "stock_product_request_shipments_account_id_id_key" ON "stock_product_request_shipments"("account_id", "id");
CREATE INDEX "stock_product_request_shipments_account_id_idx" ON "stock_product_request_shipments"("account_id");
CREATE INDEX "stock_product_request_shipments_request_id_idx" ON "stock_product_request_shipments"("request_id");
CREATE INDEX "stock_product_request_shipments_transfer_id_idx" ON "stock_product_request_shipments"("transfer_id");
ALTER TABLE "stock_product_request_shipments" ADD CONSTRAINT "stock_product_request_shipments_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_product_request_shipments" ADD CONSTRAINT "stock_product_request_shipments_request_fkey" FOREIGN KEY ("account_id", "request_id") REFERENCES "stock_product_requests"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_product_request_shipments" ADD CONSTRAINT "stock_product_request_shipments_transfer_fkey" FOREIGN KEY ("account_id", "transfer_id") REFERENCES "stock_transfers"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Daha önceki sevkler kayda geçer.
INSERT INTO "stock_product_request_shipments" ("id", "account_id", "request_id", "transfer_id", "lines", "created_by_name", "created_at")
SELECT gen_random_uuid(), r."account_id", r."id", r."transfer_id",
  COALESCE((SELECT jsonb_agg(jsonb_build_object('lineId', l."id", 'quantity', l."shipped_quantity"::text)) FROM "stock_product_request_lines" l WHERE l."request_id" = r."id"), '[]'::jsonb),
  COALESCE(r."decided_by_name", ''), r."updated_at"
FROM "stock_product_requests" r WHERE r."status" = 'SHIPPED' AND r."transfer_id" IS NOT NULL;

ALTER TABLE "stock_product_request_shipments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_product_request_shipments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_product_request_shipments"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
