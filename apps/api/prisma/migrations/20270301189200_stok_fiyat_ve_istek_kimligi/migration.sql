-- Satır fiyatı kuruşa (siparişte kuruşun iki hanesine) tam oturmuyorsa asıl
-- değeri; transferdeki exact_unit_price ile aynı. Tam oturuyorsa boştur, eski
-- satırlar olduğu gibi kalır.
ALTER TABLE "purchase_order_lines" ADD COLUMN "exact_unit_price" DECIMAL(18,6);
ALTER TABLE "purchase_receipt_lines" ADD COLUMN "exact_unit_price" DECIMAL(18,6);
ALTER TABLE "stock_entry_lines" ADD COLUMN "exact_unit_price" DECIMAL(18,6);
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_exact_price_check"
  CHECK ("exact_unit_price" IS NULL OR ("exact_unit_price" >= 0 AND "unit_price" IS NOT NULL));
ALTER TABLE "purchase_receipt_lines" ADD CONSTRAINT "purchase_receipt_lines_exact_price_check"
  CHECK ("exact_unit_price" IS NULL OR ("exact_unit_price" >= 0 AND "unit_price" IS NOT NULL));
ALTER TABLE "stock_entry_lines" ADD CONSTRAINT "stock_entry_lines_exact_price_check"
  CHECK ("exact_unit_price" IS NULL OR ("exact_unit_price" >= 0 AND "unit_price" IS NOT NULL));

-- Stok girişi, zayi ve transferde yanıtı kaybolan isteğin tekrarı: isteğin
-- kimliği, içeriği ve açtığı kayıtlar.
CREATE TABLE "stock_request_keys" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "content" JSONB NOT NULL,
    "record_ids" UUID[] NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_request_keys_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_request_keys_kind_check" CHECK ("kind" IN ('ENTRY', 'WASTE', 'TRANSFER'))
);
CREATE INDEX "stock_request_keys_account_id_idx" ON "stock_request_keys"("account_id");
CREATE INDEX "stock_request_keys_branch_id_idx" ON "stock_request_keys"("branch_id");
ALTER TABLE "stock_request_keys" ADD CONSTRAINT "stock_request_keys_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_request_keys" ADD CONSTRAINT "stock_request_keys_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "stock_request_keys" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_request_keys" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_request_keys"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
