-- Kardo üstünlük turu 2 (banka): banka hesapları ve ekstre eşleme, bilinen IBAN,
-- çek/senet portföyü ve durum geçmişi, vergi takvimi. Tutarlar kuruş.

CREATE TABLE "bank_accounts" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "bank_name" TEXT,
    "iban" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'TRY',
    "opening_balance" INTEGER NOT NULL DEFAULT 0,
    "opening_date" DATE NOT NULL,
    "archived_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bank_accounts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "bank_statement_imports" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "bank_account_id" UUID NOT NULL,
    "file_name" TEXT NOT NULL,
    "created" INTEGER NOT NULL DEFAULT 0,
    "duplicates" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_statement_imports_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "bank_statement_lines" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "bank_account_id" UUID NOT NULL,
    "import_id" UUID,
    "txn_date" DATE NOT NULL,
    "description" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "balance" INTEGER,
    "counterparty_iban" TEXT,
    "counterparty_name" TEXT,
    "reference" TEXT,
    "fingerprint" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "match_kind" TEXT,
    "party_id" UUID,
    "document_id" UUID,
    "expense_id" UUID,
    "cheque_id" UUID,
    "match_note" TEXT,
    "matched_by_id" UUID,
    "matched_by_name" TEXT,
    "matched_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bank_statement_lines_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "known_ibans" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "iban" TEXT NOT NULL,
    "party_id" UUID NOT NULL,
    "label" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "known_ibans_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "cheques" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "direction" TEXT NOT NULL,
    "instrument" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "party_id" UUID NOT NULL,
    "serial_no" TEXT NOT NULL,
    "bank_name" TEXT,
    "drawer_name" TEXT,
    "amount" INTEGER NOT NULL,
    "issue_date" DATE NOT NULL,
    "due_date" DATE NOT NULL,
    "endorsed_to_id" UUID,
    "bank_account_id" UUID,
    "document_id" UUID,
    "endorse_document_id" UUID,
    "note" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cheques_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "cheque_events" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "cheque_id" UUID NOT NULL,
    "from_status" TEXT,
    "to_status" TEXT NOT NULL,
    "event_date" DATE NOT NULL,
    "note" TEXT,
    "document_id" UUID,
    "effect" TEXT,
    "actor_id" UUID,
    "actor_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cheque_events_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "tax_calendar_entries" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "period" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "due_date" DATE NOT NULL,
    "original_due_date" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "amount" INTEGER,
    "paid_amount" INTEGER,
    "note" TEXT,
    "done_by_id" UUID,
    "done_by_name" TEXT,
    "done_at" TIMESTAMP(3),
    "reminded_days" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tax_calendar_entries_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "bank_accounts_account_id_idx" ON "bank_accounts"("account_id");

CREATE INDEX "bank_accounts_business_id_idx" ON "bank_accounts"("business_id");

CREATE UNIQUE INDEX "bank_accounts_account_id_id_key" ON "bank_accounts"("account_id", "id");

CREATE INDEX "bank_statement_imports_account_id_idx" ON "bank_statement_imports"("account_id");

CREATE INDEX "bank_statement_imports_bank_account_id_created_at_idx" ON "bank_statement_imports"("bank_account_id", "created_at");

CREATE UNIQUE INDEX "bank_statement_imports_account_id_id_key" ON "bank_statement_imports"("account_id", "id");

CREATE INDEX "bank_statement_lines_account_id_idx" ON "bank_statement_lines"("account_id");

CREATE INDEX "bank_statement_lines_bank_account_id_txn_date_idx" ON "bank_statement_lines"("bank_account_id", "txn_date");

CREATE INDEX "bank_statement_lines_business_id_status_idx" ON "bank_statement_lines"("business_id", "status");

CREATE UNIQUE INDEX "bank_statement_lines_bank_account_id_fingerprint_key" ON "bank_statement_lines"("bank_account_id", "fingerprint");

CREATE INDEX "known_ibans_account_id_idx" ON "known_ibans"("account_id");

CREATE UNIQUE INDEX "known_ibans_business_id_iban_key" ON "known_ibans"("business_id", "iban");

CREATE INDEX "cheques_account_id_idx" ON "cheques"("account_id");

CREATE INDEX "cheques_business_id_direction_status_due_date_idx" ON "cheques"("business_id", "direction", "status", "due_date");

CREATE INDEX "cheques_party_id_idx" ON "cheques"("party_id");

CREATE UNIQUE INDEX "cheques_account_id_id_key" ON "cheques"("account_id", "id");

CREATE INDEX "cheque_events_account_id_idx" ON "cheque_events"("account_id");

CREATE INDEX "cheque_events_cheque_id_created_at_idx" ON "cheque_events"("cheque_id", "created_at");

CREATE INDEX "tax_calendar_entries_account_id_idx" ON "tax_calendar_entries"("account_id");

CREATE INDEX "tax_calendar_entries_business_id_due_date_idx" ON "tax_calendar_entries"("business_id", "due_date");

CREATE UNIQUE INDEX "tax_calendar_entries_account_id_id_key" ON "tax_calendar_entries"("account_id", "id");

CREATE UNIQUE INDEX "tax_calendar_entries_business_id_kind_period_key" ON "tax_calendar_entries"("business_id", "kind", "period");

ALTER TABLE "bank_statement_imports" ADD CONSTRAINT "bank_statement_imports_account_id_bank_account_id_fkey" FOREIGN KEY ("account_id", "bank_account_id") REFERENCES "bank_accounts"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_account_id_bank_account_id_fkey" FOREIGN KEY ("account_id", "bank_account_id") REFERENCES "bank_accounts"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_account_id_import_id_fkey" FOREIGN KEY ("account_id", "import_id") REFERENCES "bank_statement_imports"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "cheque_events" ADD CONSTRAINT "cheque_events_account_id_cheque_id_fkey" FOREIGN KEY ("account_id", "cheque_id") REFERENCES "cheques"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Mevcut tablolara bağlar (Prisma modelinde geri ilişki tutulmaz).
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bank_statement_imports" ADD CONSTRAINT "bank_statement_imports_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "known_ibans" ADD CONSTRAINT "known_ibans_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cheque_events" ADD CONSTRAINT "cheque_events_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "tax_calendar_entries" ADD CONSTRAINT "tax_calendar_entries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "known_ibans" ADD CONSTRAINT "known_ibans_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "tax_calendar_entries" ADD CONSTRAINT "tax_calendar_entries_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bank_accounts" ADD CONSTRAINT "bank_accounts_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "known_ibans" ADD CONSTRAINT "known_ibans_account_id_party_id_fkey" FOREIGN KEY ("account_id", "party_id") REFERENCES "ledger_parties"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_account_id_party_id_fkey" FOREIGN KEY ("account_id", "party_id") REFERENCES "ledger_parties"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_endorsed_to_id_fkey" FOREIGN KEY ("endorsed_to_id") REFERENCES "ledger_parties"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_bank_account_id_fkey" FOREIGN KEY ("bank_account_id") REFERENCES "bank_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "ledger_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_endorse_document_id_fkey" FOREIGN KEY ("endorse_document_id") REFERENCES "ledger_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "cheque_events" ADD CONSTRAINT "cheque_events_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "ledger_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_party_id_fkey" FOREIGN KEY ("party_id") REFERENCES "ledger_parties"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "ledger_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "expenses"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_cheque_id_fkey" FOREIGN KEY ("cheque_id") REFERENCES "cheques"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Değer denetimleri.
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_status_check" CHECK ("status" IN ('OPEN', 'MATCHED', 'IGNORED'));
ALTER TABLE "bank_statement_lines" ADD CONSTRAINT "bank_statement_lines_amount_check" CHECK ("amount" <> 0);
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_direction_check" CHECK ("direction" IN ('RECEIVED', 'ISSUED'));
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_instrument_check" CHECK ("instrument" IN ('CHEQUE', 'NOTE'));
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_status_check" CHECK ("status" IN ('PORTFOLIO', 'ENDORSED', 'COLLECTED', 'BOUNCED', 'RETURNED', 'ISSUED', 'PAID'));
ALTER TABLE "cheques" ADD CONSTRAINT "cheques_amount_check" CHECK ("amount" > 0);
ALTER TABLE "tax_calendar_entries" ADD CONSTRAINT "tax_calendar_entries_status_check" CHECK ("status" IN ('OPEN', 'DONE'));

-- Hesap ayrımı: satır düzeyi güvenlik.
ALTER TABLE "bank_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "bank_accounts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "bank_accounts"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "bank_statement_imports" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "bank_statement_imports" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "bank_statement_imports"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "bank_statement_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "bank_statement_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "bank_statement_lines"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "known_ibans" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "known_ibans" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "known_ibans"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "cheques" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "cheques" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "cheques"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "cheque_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "cheque_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "cheque_events"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "tax_calendar_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tax_calendar_entries" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "tax_calendar_entries"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

