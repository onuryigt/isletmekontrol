-- Son kullanma engeli zamanlayıcısı: son günlerde son kullanma tarihi dolan
-- (kalanı olan) partisi bulunan hesaplar. Hesaplar arası okuma yalnız kimlik
-- listesi için; eşitleme hesabın kendi bağlamında (RLS altında) çalışır.
CREATE FUNCTION stock_lot_expiry_account_ids()
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT DISTINCT "account_id" FROM "stock_lots"
    WHERE "remaining" > 0 AND "expiry_date" IS NOT NULL
      AND "expiry_date" BETWEEN CURRENT_DATE - 7 AND CURRENT_DATE + 1
  $$;
REVOKE ALL ON FUNCTION stock_lot_expiry_account_ids() FROM PUBLIC;

-- Teslim farkı fatura taslağı: transferin fark tutanağına bağlı taslak
-- (kullanıcı onaylar). Transfer başına en çok bir açık taslak.
ALTER TABLE "ledger_invoices" ADD COLUMN "difference_of_transfer_id" UUID;
ALTER TABLE "ledger_invoices" ADD CONSTRAINT "ledger_invoices_difference_of_transfer_id_fkey"
  FOREIGN KEY ("difference_of_transfer_id") REFERENCES "stock_transfers"("id") ON DELETE SET NULL ON UPDATE CASCADE;
CREATE INDEX "ledger_invoices_difference_of_transfer_id_idx" ON "ledger_invoices"("difference_of_transfer_id");
