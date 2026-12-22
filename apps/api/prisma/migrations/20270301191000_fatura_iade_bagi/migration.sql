-- isletme-102 ve isletme-106: iade faturası, iade edilen asıl faturaya ve
-- kalemlerine bağlanır. Eski satırlar değişmez; boş bağ "bağlantısız iade" demektir.
ALTER TABLE "ledger_invoices" ADD COLUMN "return_of_id" UUID;
-- ORIGINAL: asıl faturadan açıldı. LINKED: elle girilmişti, sonradan bağlandı.
ALTER TABLE "ledger_invoices" ADD COLUMN "return_source" TEXT;
ALTER TABLE "ledger_invoices" ADD CONSTRAINT "ledger_invoices_return_source_check" CHECK (("return_of_id" IS NULL OR "is_return") AND "return_source" IN ('ORIGINAL', 'LINKED'));
ALTER TABLE "ledger_invoices" ADD CONSTRAINT "ledger_invoices_return_of_id_fkey" FOREIGN KEY ("return_of_id") REFERENCES "ledger_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "ledger_invoices_return_of_id_idx" ON "ledger_invoices"("return_of_id");
ALTER TABLE "ledger_invoice_lines" ADD COLUMN "return_of_line_id" UUID;

-- Yanıtı kaybolan iade isteği yinelenince ikinci iade açılmaz.
ALTER TABLE "stock_request_keys" DROP CONSTRAINT "stock_request_keys_kind_check";
ALTER TABLE "stock_request_keys" ADD CONSTRAINT "stock_request_keys_kind_check" CHECK ("kind" IN ('ENTRY', 'WASTE', 'TRANSFER', 'INVOICE_RETURN'));
