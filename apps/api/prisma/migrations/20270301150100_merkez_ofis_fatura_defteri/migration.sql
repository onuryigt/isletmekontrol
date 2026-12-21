-- k-merkez ikinci geçiş: merkez şubesi ayarı, ücret faturasının şube fatura
-- defterine (LedgerInvoice) yazılması ve KDV.
--
-- 1) franchise_office_settings: hesap başına tek satır. Merkez şubesi ücret
--    faturasının satış tarafıdır; KDV oranı faturaya uygulanır.
-- 2) franchise_fee_bills: KDV ve genel toplam, oluşan iki fatura belgesi.
-- 3) ledger_invoices.franchise_fee_bill_id: belgenin ücret faturasından
--    oluştuğunu gösterir; böyle belge fatura ekranından iptal edilemez
--    (tek kaynak ücret faturasıdır).

CREATE TABLE "franchise_office_settings" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "account_id" UUID NOT NULL,
    "hq_branch_id" UUID,
    "vat_rate" INTEGER NOT NULL DEFAULT 20,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "franchise_office_settings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "franchise_office_settings_vat_rate_check" CHECK ("vat_rate" >= 0 AND "vat_rate" <= 100)
);

CREATE UNIQUE INDEX "franchise_office_settings_account_id_key" ON "franchise_office_settings"("account_id");

ALTER TABLE "franchise_office_settings" ADD CONSTRAINT "franchise_office_settings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "franchise_office_settings" ADD CONSTRAINT "franchise_office_settings_account_id_hq_branch_id_fkey" FOREIGN KEY ("account_id", "hq_branch_id") REFERENCES "branches"("account_id", "id") ON DELETE SET NULL ("hq_branch_id") ON UPDATE CASCADE;
ALTER TABLE "franchise_office_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "franchise_office_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "franchise_office_settings" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "franchise_fee_bills" ADD COLUMN "vat_rate" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "franchise_fee_bills" ADD COLUMN "vat_total" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "franchise_fee_bills" ADD COLUMN "grand_total" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "franchise_fee_bills" ADD COLUMN "sales_invoice_id" UUID;
ALTER TABLE "franchise_fee_bills" ADD COLUMN "purchase_invoice_id" UUID;
UPDATE "franchise_fee_bills" SET "grand_total" = "total";

ALTER TABLE "ledger_invoices" ADD COLUMN "franchise_fee_bill_id" UUID;
CREATE INDEX "ledger_invoices_franchise_fee_bill_id_idx" ON "ledger_invoices"("franchise_fee_bill_id");
