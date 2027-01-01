-- Düzenli tedarikçinin gelmeyen faturası için verilen karar: bu dönem gelmeyecek ya da artık beklenmiyor.
-- Eski sürüm okumaz ve yazmaz.
CREATE TABLE "ledger_expected_invoices" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "last_day" DATE NOT NULL,
    "skipped_to" DATE,
    "decided_by_id" UUID,
    "decided_by_name" TEXT NOT NULL,
    "decided_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_expected_invoices_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "ledger_expected_invoices_account_id_branch_id_party_id_key" ON "ledger_expected_invoices"("account_id", "branch_id", "party_id");

ALTER TABLE "ledger_expected_invoices" ADD CONSTRAINT "ledger_expected_invoices_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ledger_expected_invoices" ADD CONSTRAINT "ledger_expected_invoices_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ledger_expected_invoices" ADD CONSTRAINT "ledger_expected_invoices_account_id_party_id_fkey" FOREIGN KEY ("account_id", "party_id") REFERENCES "ledger_parties"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ledger_expected_invoices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ledger_expected_invoices" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ledger_expected_invoices" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
