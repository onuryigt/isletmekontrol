-- cari2: ödeme ve tahsilatta iskonto (kuruş). Carinin borcunu kapatan tutar = grand_total + settlement_discount.
ALTER TABLE "ledger_invoices" ADD COLUMN "settlement_discount" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ledger_invoices" ADD CONSTRAINT "ledger_invoices_settlement_discount_check" CHECK ("settlement_discount" >= 0);
