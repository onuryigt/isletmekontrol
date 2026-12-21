-- Kapanış turu (k-fatura): toplu fatura okuma (parti, sıra, yeniden okuma,
-- eşleşme onayı). Dosyalar diskte (fotoğraf, PDF) ya da satırda (XML) durur.
CREATE TABLE "invoice_read_batches" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "invoice_read_batches_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "invoice_read_batches_account_id_id_key" ON "invoice_read_batches"("account_id", "id");
CREATE INDEX "invoice_read_batches_account_id_idx" ON "invoice_read_batches"("account_id");
CREATE INDEX "invoice_read_batches_business_id_created_at_idx" ON "invoice_read_batches"("business_id", "created_at");
ALTER TABLE "invoice_read_batches" ADD CONSTRAINT "invoice_read_batches_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "invoice_read_batches" ADD CONSTRAINT "invoice_read_batches_business_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "invoice_read_items" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "batch_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "file_name" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "file_hash" TEXT NOT NULL,
    "storage_key" TEXT,
    "xml" TEXT,
    "status" TEXT NOT NULL DEFAULT 'QUEUED',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "error" TEXT,
    "via" TEXT,
    "draft" JSONB,
    "supplier_name" TEXT,
    "supplier_tax_id" TEXT,
    "document_no" TEXT,
    "document_date" DATE,
    "draft_total" INTEGER,
    "read_at" TIMESTAMP(3),
    "read_by_name" TEXT,
    "invoice_id" UUID,
    "confirmed_at" TIMESTAMP(3),
    "confirmed_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "invoice_read_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "invoice_read_items_status_check" CHECK ("status" IN ('QUEUED', 'READING', 'READ', 'FAILED', 'CONFIRMED', 'DISMISSED')),
    CONSTRAINT "invoice_read_items_via_check" CHECK ("via" IS NULL OR "via" IN ('XML', 'READER')),
    CONSTRAINT "invoice_read_items_position_check" CHECK ("position" >= 0)
);
CREATE UNIQUE INDEX "invoice_read_items_account_id_id_key" ON "invoice_read_items"("account_id", "id");
CREATE INDEX "invoice_read_items_account_id_idx" ON "invoice_read_items"("account_id");
CREATE INDEX "invoice_read_items_batch_id_position_idx" ON "invoice_read_items"("batch_id", "position");
CREATE INDEX "invoice_read_items_business_id_file_hash_idx" ON "invoice_read_items"("business_id", "file_hash");
CREATE INDEX "invoice_read_items_business_id_status_idx" ON "invoice_read_items"("business_id", "status");
ALTER TABLE "invoice_read_items" ADD CONSTRAINT "invoice_read_items_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "invoice_read_items" ADD CONSTRAINT "invoice_read_items_batch_fkey" FOREIGN KEY ("account_id", "batch_id") REFERENCES "invoice_read_batches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "invoice_read_items" ADD CONSTRAINT "invoice_read_items_business_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "invoice_read_items" ADD CONSTRAINT "invoice_read_items_invoice_fkey" FOREIGN KEY ("account_id", "invoice_id") REFERENCES "ledger_invoices"("account_id", "id") ON DELETE SET NULL ("invoice_id") ON UPDATE CASCADE;

ALTER TABLE "invoice_read_batches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invoice_read_batches" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "invoice_read_batches" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "invoice_read_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invoice_read_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "invoice_read_items" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
