-- Mutabakat e-postasına PDF eki ayarı (tur başına; varsayılan açık).
ALTER TABLE "ledger_statement_rounds" ADD COLUMN "email_attach_pdf" BOOLEAN NOT NULL DEFAULT true;

-- Toplu fatura okumada stoğa giriş deposu: partinin varsayılanı ve belge başına değiştirme.
ALTER TABLE "invoice_read_batches" ADD COLUMN "default_warehouse_id" UUID;
ALTER TABLE "invoice_read_items" ADD COLUMN "warehouse_id" UUID;
ALTER TABLE "invoice_read_items" ADD COLUMN "warehouse_set" BOOLEAN NOT NULL DEFAULT false;
