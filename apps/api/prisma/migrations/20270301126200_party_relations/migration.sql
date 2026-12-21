-- cari2 (B): taksitli ödeme planı, ödeme sözü, cari mutabakat mektubu turları, fatura itirazı.
-- Tutarlar kuruş. Durumlar (taksit, söz) saklanmaz; onaylı ödeme ve tahsilatlardan hesaplanır.

CREATE TABLE "ledger_payment_plans" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "side" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "total_amount" INTEGER NOT NULL,
    "count_from" DATE NOT NULL,
    "interval" TEXT NOT NULL,
    "invoice_ids" JSONB NOT NULL DEFAULT '[]',
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "cancel_reason" TEXT,
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by_id" UUID,
    "cancelled_by_name" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ledger_payment_plans_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ledger_payment_plans_side_check" CHECK ("side" IN ('PAYABLE', 'RECEIVABLE')),
    CONSTRAINT "ledger_payment_plans_interval_check" CHECK ("interval" IN ('WEEK', 'MONTH', 'CUSTOM')),
    CONSTRAINT "ledger_payment_plans_status_check" CHECK ("status" IN ('ACTIVE', 'CANCELLED')),
    CONSTRAINT "ledger_payment_plans_amount_check" CHECK ("total_amount" > 0)
);

CREATE TABLE "ledger_payment_plan_installments" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "plan_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "due_date" DATE NOT NULL,
    "amount" INTEGER NOT NULL,
    CONSTRAINT "ledger_payment_plan_installments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ledger_payment_plan_installments_amount_check" CHECK ("amount" > 0)
);

CREATE TABLE "ledger_payment_promises" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "side" TEXT NOT NULL,
    "given_on" DATE NOT NULL,
    "promise_date" DATE NOT NULL,
    "amount" INTEGER NOT NULL,
    "promised_by" TEXT,
    "note" TEXT,
    "cancelled_at" TIMESTAMP(3),
    "cancel_reason" TEXT,
    "cancelled_by_name" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ledger_payment_promises_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ledger_payment_promises_side_check" CHECK ("side" IN ('PAYABLE', 'RECEIVABLE')),
    CONSTRAINT "ledger_payment_promises_amount_check" CHECK ("amount" > 0)
);

CREATE TABLE "ledger_statement_rounds" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "cutoff_date" DATE NOT NULL,
    "title" TEXT NOT NULL,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "closed_at" TIMESTAMP(3),
    "closed_by_name" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ledger_statement_rounds_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ledger_statement_rounds_status_check" CHECK ("status" IN ('OPEN', 'CLOSED'))
);

CREATE TABLE "ledger_statement_letters" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "round_id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "party_name" TEXT NOT NULL,
    "party_email" TEXT,
    "party_tax_id" TEXT,
    "payable" INTEGER NOT NULL,
    "receivable" INTEGER NOT NULL,
    "balance" INTEGER NOT NULL,
    "response" TEXT NOT NULL DEFAULT 'PENDING',
    "reported_balance" INTEGER,
    "response_note" TEXT,
    "responded_at" TIMESTAMP(3),
    "response_by_name" TEXT,
    "sent_at" TIMESTAMP(3),
    "sent_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ledger_statement_letters_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ledger_statement_letters_response_check" CHECK ("response" IN ('PENDING', 'AGREED', 'DISAGREED', 'NO_RESPONSE'))
);

CREATE TABLE "ledger_invoice_disputes" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "party_id" UUID,
    "raised_by" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "resolution_note" TEXT,
    "resolved_at" TIMESTAMP(3),
    "resolved_by_id" UUID,
    "resolved_by_name" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ledger_invoice_disputes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ledger_invoice_disputes_raised_by_check" CHECK ("raised_by" IN ('US', 'PARTY')),
    CONSTRAINT "ledger_invoice_disputes_status_check" CHECK ("status" IN ('OPEN', 'ACCEPTED', 'REJECTED')),
    CONSTRAINT "ledger_invoice_disputes_amount_check" CHECK ("amount" > 0)
);

CREATE UNIQUE INDEX "ledger_payment_plans_account_id_id_key" ON "ledger_payment_plans"("account_id", "id");
CREATE INDEX "ledger_payment_plans_account_id_idx" ON "ledger_payment_plans"("account_id");
CREATE INDEX "ledger_payment_plans_party_id_status_idx" ON "ledger_payment_plans"("party_id", "status");
CREATE UNIQUE INDEX "ledger_payment_plan_installments_plan_id_seq_key" ON "ledger_payment_plan_installments"("plan_id", "seq");
CREATE INDEX "ledger_payment_plan_installments_account_id_idx" ON "ledger_payment_plan_installments"("account_id");
CREATE INDEX "ledger_payment_promises_account_id_idx" ON "ledger_payment_promises"("account_id");
CREATE INDEX "ledger_payment_promises_party_id_promise_date_idx" ON "ledger_payment_promises"("party_id", "promise_date");
CREATE INDEX "ledger_payment_promises_business_id_promise_date_idx" ON "ledger_payment_promises"("business_id", "promise_date");
CREATE UNIQUE INDEX "ledger_statement_rounds_account_id_id_key" ON "ledger_statement_rounds"("account_id", "id");
CREATE INDEX "ledger_statement_rounds_account_id_idx" ON "ledger_statement_rounds"("account_id");
CREATE INDEX "ledger_statement_rounds_business_id_cutoff_date_idx" ON "ledger_statement_rounds"("business_id", "cutoff_date");
CREATE UNIQUE INDEX "ledger_statement_letters_round_id_party_id_key" ON "ledger_statement_letters"("round_id", "party_id");
CREATE INDEX "ledger_statement_letters_account_id_idx" ON "ledger_statement_letters"("account_id");
CREATE INDEX "ledger_statement_letters_party_id_idx" ON "ledger_statement_letters"("party_id");
CREATE INDEX "ledger_invoice_disputes_account_id_idx" ON "ledger_invoice_disputes"("account_id");
CREATE INDEX "ledger_invoice_disputes_invoice_id_idx" ON "ledger_invoice_disputes"("invoice_id");
CREATE INDEX "ledger_invoice_disputes_party_id_status_idx" ON "ledger_invoice_disputes"("party_id", "status");
CREATE INDEX "ledger_invoice_disputes_business_id_status_idx" ON "ledger_invoice_disputes"("business_id", "status");
-- Bir faturada aynı anda tek açık itiraz.
CREATE UNIQUE INDEX "ledger_invoice_disputes_open_key" ON "ledger_invoice_disputes"("invoice_id") WHERE "status" = 'OPEN';

ALTER TABLE "ledger_payment_plans" ADD CONSTRAINT "ledger_payment_plans_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ledger_payment_plans" ADD CONSTRAINT "ledger_payment_plans_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ledger_payment_plans" ADD CONSTRAINT "ledger_payment_plans_account_id_party_id_fkey" FOREIGN KEY ("account_id", "party_id") REFERENCES "ledger_parties"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ledger_payment_plan_installments" ADD CONSTRAINT "ledger_payment_plan_installments_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ledger_payment_plan_installments" ADD CONSTRAINT "ledger_payment_plan_installments_account_id_plan_id_fkey" FOREIGN KEY ("account_id", "plan_id") REFERENCES "ledger_payment_plans"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ledger_payment_promises" ADD CONSTRAINT "ledger_payment_promises_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ledger_payment_promises" ADD CONSTRAINT "ledger_payment_promises_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ledger_payment_promises" ADD CONSTRAINT "ledger_payment_promises_account_id_party_id_fkey" FOREIGN KEY ("account_id", "party_id") REFERENCES "ledger_parties"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ledger_statement_rounds" ADD CONSTRAINT "ledger_statement_rounds_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ledger_statement_rounds" ADD CONSTRAINT "ledger_statement_rounds_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ledger_statement_letters" ADD CONSTRAINT "ledger_statement_letters_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ledger_statement_letters" ADD CONSTRAINT "ledger_statement_letters_account_id_round_id_fkey" FOREIGN KEY ("account_id", "round_id") REFERENCES "ledger_statement_rounds"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ledger_statement_letters" ADD CONSTRAINT "ledger_statement_letters_account_id_party_id_fkey" FOREIGN KEY ("account_id", "party_id") REFERENCES "ledger_parties"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ledger_invoice_disputes" ADD CONSTRAINT "ledger_invoice_disputes_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ledger_invoice_disputes" ADD CONSTRAINT "ledger_invoice_disputes_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ledger_invoice_disputes" ADD CONSTRAINT "ledger_invoice_disputes_account_id_invoice_id_fkey" FOREIGN KEY ("account_id", "invoice_id") REFERENCES "ledger_invoices"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ledger_payment_plans" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ledger_payment_plans" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ledger_payment_plans"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "ledger_payment_plan_installments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ledger_payment_plan_installments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ledger_payment_plan_installments"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "ledger_payment_promises" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ledger_payment_promises" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ledger_payment_promises"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "ledger_statement_rounds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ledger_statement_rounds" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ledger_statement_rounds"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "ledger_statement_letters" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ledger_statement_letters" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ledger_statement_letters"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "ledger_invoice_disputes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ledger_invoice_disputes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ledger_invoice_disputes"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
