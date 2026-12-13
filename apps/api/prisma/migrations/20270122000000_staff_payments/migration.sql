-- 46. aşama: personel ödemeleri. Hak ediş (işletmenin personele borcu) ve
-- ödeme kayıtları, ödeme belgeleri. Tutarlar kuruş.
CREATE TYPE "StaffLedgerKind" AS ENUM ('ACCRUAL', 'PAYMENT');
CREATE TYPE "StaffPaymentCategory" AS ENUM ('SALARY', 'BONUS', 'PENSION', 'OVERTIME', 'ADVANCE', 'TRAVEL', 'OTHER');
CREATE TYPE "StaffPaymentMethod" AS ENUM ('CASH', 'BANK_TRANSFER', 'CARD', 'OTHER');

CREATE TABLE "staff_ledger_entries" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "kind" "StaffLedgerKind" NOT NULL,
    "category" "StaffPaymentCategory" NOT NULL,
    "amount" INTEGER NOT NULL,
    "entry_date" DATE NOT NULL,
    "period_start" DATE,
    "period_end" DATE,
    "method" "StaffPaymentMethod",
    "bank_name" TEXT,
    "description" TEXT,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "source_key" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "updated_by_id" UUID,
    "updated_by_name" TEXT,
    "deleted_at" TIMESTAMP(3),
    "deleted_by_id" UUID,
    "deleted_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "staff_ledger_entries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "staff_ledger_entries_amount_check" CHECK ("amount" > 0 AND "amount" <= 1000000000),
    CONSTRAINT "staff_ledger_entries_period_check" CHECK ("period_start" IS NULL OR "period_end" IS NULL OR "period_start" <= "period_end"),
    CONSTRAINT "staff_ledger_entries_method_check" CHECK ("kind" = 'PAYMENT' OR ("method" IS NULL AND "bank_name" IS NULL)),
    CONSTRAINT "staff_ledger_entries_source_check" CHECK ("source" IN ('MANUAL', 'BONUS', 'ESTIMATE'))
);

CREATE TABLE "staff_ledger_documents" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "entry_id" UUID NOT NULL,
    "storage_key" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "uploaded_by_id" UUID,
    "uploaded_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_ledger_documents_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "staff_ledger_entries_account_id_id_key" ON "staff_ledger_entries"("account_id", "id");
CREATE UNIQUE INDEX "staff_ledger_entries_account_id_source_key_key" ON "staff_ledger_entries"("account_id", "source_key");
CREATE INDEX "staff_ledger_entries_account_id_idx" ON "staff_ledger_entries"("account_id");
CREATE INDEX "staff_ledger_entries_membership_id_entry_date_idx" ON "staff_ledger_entries"("membership_id", "entry_date");
CREATE INDEX "staff_ledger_entries_account_id_entry_date_idx" ON "staff_ledger_entries"("account_id", "entry_date");
CREATE INDEX "staff_ledger_documents_account_id_idx" ON "staff_ledger_documents"("account_id");
CREATE INDEX "staff_ledger_documents_entry_id_idx" ON "staff_ledger_documents"("entry_id");

ALTER TABLE "staff_ledger_entries" ADD CONSTRAINT "staff_ledger_entries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "staff_ledger_entries" ADD CONSTRAINT "staff_ledger_entries_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "staff_ledger_documents" ADD CONSTRAINT "staff_ledger_documents_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "staff_ledger_documents" ADD CONSTRAINT "staff_ledger_documents_account_id_entry_id_fkey" FOREIGN KEY ("account_id", "entry_id") REFERENCES "staff_ledger_entries"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Önceden "ödendi" işaretlenmiş primler hak ediş olarak gelir (35. aşama).
-- Kaynak anahtarı aynı primin ikinci kez yazılmasını engeller.
ALTER TABLE "bonus_payouts" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "bonus_plans" NO FORCE ROW LEVEL SECURITY;
ALTER TABLE "businesses" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "staff_ledger_entries" (
    "id", "account_id", "membership_id", "kind", "category", "amount", "entry_date",
    "period_start", "period_end", "description", "source", "source_key",
    "created_by_id", "created_by_name", "created_at", "updated_at"
)
SELECT gen_random_uuid(), bp."account_id", bp."membership_id", 'ACCRUAL', 'BONUS', LEAST(bp."amount", 1000000000),
       (bp."paid_at" AT TIME ZONE COALESCE(NULLIF(b."timezone", ''), 'Europe/Istanbul'))::date,
       bp."period_start", bp."period_end", 'Prim: ' || pl."name", 'BONUS', 'bonus:' || bp."id"::text,
       NULL, bp."paid_by_name", bp."paid_at", CURRENT_TIMESTAMP
FROM "bonus_payouts" bp
JOIN "bonus_plans" pl ON pl."id" = bp."plan_id"
JOIN "businesses" b ON b."id" = pl."business_id"
WHERE bp."amount" > 0;
ALTER TABLE "bonus_payouts" FORCE ROW LEVEL SECURITY;
ALTER TABLE "bonus_plans" FORCE ROW LEVEL SECURITY;
ALTER TABLE "businesses" FORCE ROW LEVEL SECURITY;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "staff_ledger_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "staff_ledger_entries" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "staff_ledger_entries"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "staff_ledger_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "staff_ledger_documents" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "staff_ledger_documents"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
