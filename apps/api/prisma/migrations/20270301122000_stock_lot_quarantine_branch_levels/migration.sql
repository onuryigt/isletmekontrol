-- Kardo üstünlük turu, ikinci tur (stok2): parti karantinası, geri çağırma belgeleri,
-- gelen geri çağırmada depo sayımı ve onayı, şubeye özel kritik/azami seviye,
-- satış ekranında geri çağrılan/karantinadaki parti engeli.

-- Parti karantinası (geri çağırmadan bağımsız).
ALTER TABLE "stock_lots"
  ADD COLUMN "quarantined_at" TIMESTAMP(3),
  ADD COLUMN "quarantine_reason" TEXT,
  ADD COLUMN "quarantined_by_id" UUID,
  ADD COLUMN "quarantined_by_name" TEXT;
ALTER TABLE "stock_lots" ADD CONSTRAINT "stock_lots_quarantine_check"
  CHECK (("quarantined_at" IS NULL AND "quarantine_reason" IS NULL)
    OR ("quarantined_at" IS NOT NULL AND length(btrim("quarantine_reason")) BETWEEN 3 AND 500));

CREATE TABLE "stock_recall_documents" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "recall_id" UUID NOT NULL,
    "file_key" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "uploaded_by_id" UUID,
    "uploaded_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "stock_recall_documents_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "stock_recall_counts" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "recall_id" UUID NOT NULL,
    "lot_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "system_quantity" DECIMAL(18,4) NOT NULL,
    "counted_quantity" DECIMAL(18,4) NOT NULL,
    "note" TEXT,
    "counted_by_id" UUID,
    "counted_by_name" TEXT NOT NULL,
    "counted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmed_by_id" UUID,
    "confirmed_by_name" TEXT,
    "confirmed_at" TIMESTAMP(3),
    CONSTRAINT "stock_recall_counts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "stock_branch_levels" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "critical_level" DECIMAL(18,4),
    "max_level" DECIMAL(18,4),
    "updated_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "stock_branch_levels_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "stock_recall_documents_account_id_idx" ON "stock_recall_documents"("account_id");
CREATE INDEX "stock_recall_documents_recall_id_idx" ON "stock_recall_documents"("recall_id");
CREATE UNIQUE INDEX "stock_recall_counts_recall_id_lot_id_key" ON "stock_recall_counts"("recall_id", "lot_id");
CREATE INDEX "stock_recall_counts_account_id_idx" ON "stock_recall_counts"("account_id");
CREATE UNIQUE INDEX "stock_branch_levels_branch_id_product_id_key" ON "stock_branch_levels"("branch_id", "product_id");
CREATE INDEX "stock_branch_levels_account_id_idx" ON "stock_branch_levels"("account_id");
CREATE INDEX "stock_branch_levels_product_id_idx" ON "stock_branch_levels"("product_id");

ALTER TABLE "stock_recall_documents" ADD CONSTRAINT "stock_recall_documents_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_recall_documents" ADD CONSTRAINT "stock_recall_documents_account_id_recall_id_fkey" FOREIGN KEY ("account_id", "recall_id") REFERENCES "stock_recalls"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_recall_counts" ADD CONSTRAINT "stock_recall_counts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_recall_counts" ADD CONSTRAINT "stock_recall_counts_account_id_recall_id_fkey" FOREIGN KEY ("account_id", "recall_id") REFERENCES "stock_recalls"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_recall_counts" ADD CONSTRAINT "stock_recall_counts_account_id_lot_id_fkey" FOREIGN KEY ("account_id", "lot_id") REFERENCES "stock_lots"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_branch_levels" ADD CONSTRAINT "stock_branch_levels_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_branch_levels" ADD CONSTRAINT "stock_branch_levels_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_branch_levels" ADD CONSTRAINT "stock_branch_levels_account_id_product_id_fkey" FOREIGN KEY ("account_id", "product_id") REFERENCES "stock_products"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Değer kuralları.
ALTER TABLE "stock_recall_documents" ADD CONSTRAINT "stock_recall_documents_values_check"
  CHECK ("size" > 0 AND "size" <= 10485760 AND length(btrim("file_name")) BETWEEN 1 AND 200);
ALTER TABLE "stock_recall_counts" ADD CONSTRAINT "stock_recall_counts_values_check"
  CHECK ("counted_quantity" >= 0 AND ("confirmed_at" IS NULL OR "confirmed_by_name" IS NOT NULL));
ALTER TABLE "stock_branch_levels" ADD CONSTRAINT "stock_branch_levels_values_check"
  CHECK (("critical_level" IS NULL OR "critical_level" >= 0) AND ("max_level" IS NULL OR "max_level" >= 0)
    AND ("critical_level" IS NULL OR "max_level" IS NULL OR "max_level" = 0 OR "max_level" >= "critical_level"));

-- Satış ekranı: geri çağrılan ya da karantinadaki parti yüzünden kullanılabilir stoğu kalmayan ürün
-- sistemce "tükendi" işaretlenir (sebep LOT_BLOCKED). Elle konan işaretlere dokunulmaz.
ALTER TABLE "pos_stock_outs" DROP CONSTRAINT "pos_stock_outs_reason_check";
ALTER TABLE "pos_stock_outs" ADD CONSTRAINT "pos_stock_outs_reason_check" CHECK (
  reason IS NULL OR reason IN ('NOT_DELIVERED', 'SOLD_OUT', 'MACHINE_FAULT', 'MERGED_MENU', 'CLOSED_PERMANENTLY', 'LOT_BLOCKED')
);

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "stock_recall_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_recall_documents" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_recall_documents"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_recall_counts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_recall_counts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_recall_counts"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "stock_branch_levels" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_branch_levels" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_branch_levels"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
