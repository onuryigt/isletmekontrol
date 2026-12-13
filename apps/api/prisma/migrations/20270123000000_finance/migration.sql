-- 47. aşama: gider, sabit maliyet, diğer ödemeler, kasa kapanışı, elle ciro (FINANCE modülü).
-- CreateEnum
CREATE TYPE "ExpensePaymentMethod" AS ENUM ('CASH_REGISTER', 'CASH', 'CARD', 'BANK_TRANSFER', 'OTHER');

-- CreateEnum
CREATE TYPE "ExpenseSource" AS ENUM ('MANUAL', 'RECURRING', 'CLOSING');

-- CreateEnum
CREATE TYPE "RecurringAmountType" AS ENUM ('FIXED', 'VARIABLE');

-- CreateEnum
CREATE TYPE "RecurringSchedule" AS ENUM ('NONE', 'DAILY', 'MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "RecurringOccurrenceStatus" AS ENUM ('PENDING', 'PAID', 'SKIPPED');

-- CreateEnum
CREATE TYPE "OtherPaymentDirection" AS ENUM ('PAYMENT', 'COLLECTION');

-- CreateEnum
CREATE TYPE "FinanceApprovalStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "ClosingLineKind" AS ENUM ('CASH', 'CARD', 'MEAL_CARD', 'ONLINE', 'TRANSFER', 'OTHER');

-- CreateEnum
CREATE TYPE "CashClosingStatus" AS ENUM ('DRAFT', 'SUBMITTED', 'APPROVED', 'REOPENED');

-- CreateEnum
CREATE TYPE "ManualRevenueOrigin" AS ENUM ('MANUAL', 'CLOSING');

-- CreateEnum
CREATE TYPE "FinanceDocumentOwner" AS ENUM ('EXPENSE', 'RECURRING_COST', 'OTHER_PAYMENT');

-- CreateTable
CREATE TABLE "expense_categories" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "system_key" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "expense_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "expenses" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "business_date" DATE NOT NULL,
    "description" TEXT,
    "amount" INTEGER NOT NULL,
    "payment_method" "ExpensePaymentMethod" NOT NULL,
    "supplier_name" TEXT,
    "source" "ExpenseSource" NOT NULL DEFAULT 'MANUAL',
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "updated_by_id" UUID,
    "updated_by_name" TEXT,
    "deleted_at" TIMESTAMP(3),
    "deleted_by_id" UUID,
    "deleted_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "expenses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recurring_costs" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "supplier_name" TEXT,
    "amount" INTEGER NOT NULL,
    "amount_type" "RecurringAmountType" NOT NULL DEFAULT 'FIXED',
    "schedule" "RecurringSchedule" NOT NULL,
    "month_days" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "year_dates" JSONB NOT NULL DEFAULT '[]',
    "payment_method" "ExpensePaymentMethod" NOT NULL DEFAULT 'BANK_TRANSFER',
    "start_date" DATE NOT NULL,
    "end_date" DATE,
    "note" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recurring_costs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recurring_cost_occurrences" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "recurring_cost_id" UUID NOT NULL,
    "due_date" DATE NOT NULL,
    "amount" INTEGER NOT NULL,
    "status" "RecurringOccurrenceStatus" NOT NULL DEFAULT 'PENDING',
    "expense_id" UUID,
    "decided_at" TIMESTAMP(3),
    "decided_by_id" UUID,
    "decided_by_name" TEXT,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recurring_cost_occurrences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "other_payments" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "direction" "OtherPaymentDirection" NOT NULL,
    "business_date" DATE NOT NULL,
    "counterparty" TEXT,
    "description" TEXT NOT NULL,
    "payment_method" "ExpensePaymentMethod" NOT NULL,
    "amount" INTEGER NOT NULL,
    "status" "FinanceApprovalStatus" NOT NULL DEFAULT 'PENDING',
    "decided_at" TIMESTAMP(3),
    "decided_by_id" UUID,
    "decided_by_name" TEXT,
    "reject_reason" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "deleted_at" TIMESTAMP(3),
    "deleted_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "other_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "closing_payment_lines" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "ClosingLineKind" NOT NULL,
    "label_match" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "system_key" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "closing_payment_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_closings" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "business_date" DATE NOT NULL,
    "status" "CashClosingStatus" NOT NULL DEFAULT 'DRAFT',
    "opening_float" INTEGER NOT NULL DEFAULT 0,
    "denominations" JSONB NOT NULL DEFAULT '[]',
    "counted_cash" INTEGER NOT NULL DEFAULT 0,
    "carry_over" INTEGER NOT NULL DEFAULT 0,
    "cash_expenses" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "count_session_id" UUID,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "submitted_at" TIMESTAMP(3),
    "submitted_by_id" UUID,
    "submitted_by_name" TEXT,
    "approved_at" TIMESTAMP(3),
    "approved_by_id" UUID,
    "approved_by_name" TEXT,
    "reopened_at" TIMESTAMP(3),
    "reopened_by_name" TEXT,
    "reopen_reason" TEXT,
    "stale_override_reason" TEXT,
    "system_snapshot" JSONB,
    "summary_email_sent_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "cash_closings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_closing_lines" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "closing_id" UUID NOT NULL,
    "line_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "kind" "ClosingLineKind" NOT NULL,
    "label_match" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "declared_amount" INTEGER NOT NULL,

    CONSTRAINT "cash_closing_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "manual_revenues" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "business_date" DATE NOT NULL,
    "origin" "ManualRevenueOrigin" NOT NULL DEFAULT 'MANUAL',
    "total" INTEGER NOT NULL,
    "lines" JSONB NOT NULL DEFAULT '[]',
    "note" TEXT,
    "entered_by_id" UUID,
    "entered_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "manual_revenues_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_branch_settings" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "closing_required" BOOLEAN NOT NULL DEFAULT true,
    "reminder_hour" INTEGER NOT NULL DEFAULT 10,
    "stale_after_hours" INTEGER NOT NULL DEFAULT 12,
    "closing_tolerance" INTEGER NOT NULL DEFAULT 100,
    "daily_email_enabled" BOOLEAN NOT NULL DEFAULT false,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "finance_branch_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "cash_closing_reminders" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "business_date" DATE NOT NULL,
    "notified" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "cash_closing_reminders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "finance_documents" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "owner_type" "FinanceDocumentOwner" NOT NULL,
    "owner_id" UUID NOT NULL,
    "storage_key" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "uploaded_by_id" UUID,
    "uploaded_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "finance_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "expense_categories_account_id_idx" ON "expense_categories"("account_id");

-- CreateIndex
CREATE INDEX "expense_categories_business_id_idx" ON "expense_categories"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_account_id_id_key" ON "expense_categories"("account_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "expense_categories_business_id_system_key_key" ON "expense_categories"("business_id", "system_key");

-- CreateIndex
CREATE INDEX "expenses_account_id_idx" ON "expenses"("account_id");

-- CreateIndex
CREATE INDEX "expenses_branch_id_business_date_idx" ON "expenses"("branch_id", "business_date");

-- CreateIndex
CREATE INDEX "expenses_category_id_idx" ON "expenses"("category_id");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_account_id_id_key" ON "expenses"("account_id", "id");

-- CreateIndex
CREATE INDEX "recurring_costs_account_id_idx" ON "recurring_costs"("account_id");

-- CreateIndex
CREATE INDEX "recurring_costs_branch_id_idx" ON "recurring_costs"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "recurring_costs_account_id_id_key" ON "recurring_costs"("account_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "recurring_cost_occurrences_expense_id_key" ON "recurring_cost_occurrences"("expense_id");

-- CreateIndex
CREATE INDEX "recurring_cost_occurrences_account_id_idx" ON "recurring_cost_occurrences"("account_id");

-- CreateIndex
CREATE INDEX "recurring_cost_occurrences_branch_id_due_date_idx" ON "recurring_cost_occurrences"("branch_id", "due_date");

-- CreateIndex
CREATE UNIQUE INDEX "recurring_cost_occurrences_recurring_cost_id_due_date_key" ON "recurring_cost_occurrences"("recurring_cost_id", "due_date");

-- CreateIndex
CREATE INDEX "other_payments_account_id_idx" ON "other_payments"("account_id");

-- CreateIndex
CREATE INDEX "other_payments_branch_id_business_date_idx" ON "other_payments"("branch_id", "business_date");

-- CreateIndex
CREATE UNIQUE INDEX "other_payments_account_id_id_key" ON "other_payments"("account_id", "id");

-- CreateIndex
CREATE INDEX "closing_payment_lines_account_id_idx" ON "closing_payment_lines"("account_id");

-- CreateIndex
CREATE INDEX "closing_payment_lines_business_id_idx" ON "closing_payment_lines"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "closing_payment_lines_account_id_id_key" ON "closing_payment_lines"("account_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "closing_payment_lines_business_id_system_key_key" ON "closing_payment_lines"("business_id", "system_key");

-- CreateIndex
CREATE INDEX "cash_closings_account_id_idx" ON "cash_closings"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "cash_closings_account_id_id_key" ON "cash_closings"("account_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "cash_closings_branch_id_business_date_key" ON "cash_closings"("branch_id", "business_date");

-- CreateIndex
CREATE INDEX "cash_closing_lines_account_id_idx" ON "cash_closing_lines"("account_id");

-- CreateIndex
CREATE INDEX "cash_closing_lines_line_id_idx" ON "cash_closing_lines"("line_id");

-- CreateIndex
CREATE UNIQUE INDEX "cash_closing_lines_closing_id_line_id_key" ON "cash_closing_lines"("closing_id", "line_id");

-- CreateIndex
CREATE INDEX "manual_revenues_account_id_idx" ON "manual_revenues"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "manual_revenues_branch_id_business_date_key" ON "manual_revenues"("branch_id", "business_date");

-- CreateIndex
CREATE INDEX "finance_branch_settings_account_id_idx" ON "finance_branch_settings"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "finance_branch_settings_account_id_branch_id_key" ON "finance_branch_settings"("account_id", "branch_id");

-- CreateIndex
CREATE INDEX "cash_closing_reminders_account_id_idx" ON "cash_closing_reminders"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "cash_closing_reminders_branch_id_business_date_key" ON "cash_closing_reminders"("branch_id", "business_date");

-- CreateIndex
CREATE INDEX "finance_documents_account_id_idx" ON "finance_documents"("account_id");

-- CreateIndex
CREATE INDEX "finance_documents_owner_type_owner_id_idx" ON "finance_documents"("owner_type", "owner_id");

-- AddForeignKey
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expense_categories" ADD CONSTRAINT "expense_categories_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_account_id_category_id_fkey" FOREIGN KEY ("account_id", "category_id") REFERENCES "expense_categories"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_costs" ADD CONSTRAINT "recurring_costs_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_costs" ADD CONSTRAINT "recurring_costs_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_costs" ADD CONSTRAINT "recurring_costs_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_costs" ADD CONSTRAINT "recurring_costs_account_id_category_id_fkey" FOREIGN KEY ("account_id", "category_id") REFERENCES "expense_categories"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_cost_occurrences" ADD CONSTRAINT "recurring_cost_occurrences_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_cost_occurrences" ADD CONSTRAINT "recurring_cost_occurrences_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_cost_occurrences" ADD CONSTRAINT "recurring_cost_occurrences_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_cost_occurrences" ADD CONSTRAINT "recurring_cost_occurrences_account_id_recurring_cost_id_fkey" FOREIGN KEY ("account_id", "recurring_cost_id") REFERENCES "recurring_costs"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_cost_occurrences" ADD CONSTRAINT "recurring_cost_occurrences_expense_id_fkey" FOREIGN KEY ("expense_id") REFERENCES "expenses"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "other_payments" ADD CONSTRAINT "other_payments_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "other_payments" ADD CONSTRAINT "other_payments_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "other_payments" ADD CONSTRAINT "other_payments_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "closing_payment_lines" ADD CONSTRAINT "closing_payment_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "closing_payment_lines" ADD CONSTRAINT "closing_payment_lines_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_closings" ADD CONSTRAINT "cash_closings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_closings" ADD CONSTRAINT "cash_closings_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_closings" ADD CONSTRAINT "cash_closings_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_closing_lines" ADD CONSTRAINT "cash_closing_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_closing_lines" ADD CONSTRAINT "cash_closing_lines_account_id_closing_id_fkey" FOREIGN KEY ("account_id", "closing_id") REFERENCES "cash_closings"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_closing_lines" ADD CONSTRAINT "cash_closing_lines_account_id_line_id_fkey" FOREIGN KEY ("account_id", "line_id") REFERENCES "closing_payment_lines"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "manual_revenues" ADD CONSTRAINT "manual_revenues_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "manual_revenues" ADD CONSTRAINT "manual_revenues_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "manual_revenues" ADD CONSTRAINT "manual_revenues_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_branch_settings" ADD CONSTRAINT "finance_branch_settings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_branch_settings" ADD CONSTRAINT "finance_branch_settings_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_closing_reminders" ADD CONSTRAINT "cash_closing_reminders_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cash_closing_reminders" ADD CONSTRAINT "cash_closing_reminders_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "finance_documents" ADD CONSTRAINT "finance_documents_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Değer kuralları.
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_amount_check" CHECK ("amount" > 0 AND "amount" <= 100000000000);
ALTER TABLE "recurring_costs" ADD CONSTRAINT "recurring_costs_values_check"
  CHECK ("amount" >= 0 AND "amount" <= 100000000000 AND ("end_date" IS NULL OR "end_date" >= "start_date"));
ALTER TABLE "recurring_cost_occurrences" ADD CONSTRAINT "recurring_cost_occurrences_values_check"
  CHECK ("amount" >= 0 AND ("expense_id" IS NULL OR "status" = 'PAID'));
ALTER TABLE "other_payments" ADD CONSTRAINT "other_payments_amount_check" CHECK ("amount" > 0 AND "amount" <= 100000000000);
ALTER TABLE "cash_closings" ADD CONSTRAINT "cash_closings_values_check"
  CHECK ("opening_float" >= 0 AND "counted_cash" >= 0 AND "carry_over" >= 0 AND "cash_expenses" >= 0);
ALTER TABLE "cash_closing_lines" ADD CONSTRAINT "cash_closing_lines_amount_check" CHECK ("declared_amount" BETWEEN -100000000000 AND 100000000000);
ALTER TABLE "manual_revenues" ADD CONSTRAINT "manual_revenues_total_check" CHECK ("total" >= 0 AND "total" <= 100000000000);
ALTER TABLE "finance_branch_settings" ADD CONSTRAINT "finance_branch_settings_values_check"
  CHECK ("reminder_hour" BETWEEN 0 AND 23 AND "stale_after_hours" BETWEEN 1 AND 168 AND "closing_tolerance" BETWEEN 0 AND 100000000);

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "expense_categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "expense_categories" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "expense_categories"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "expenses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "expenses" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "expenses"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "recurring_costs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "recurring_costs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "recurring_costs"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "recurring_cost_occurrences" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "recurring_cost_occurrences" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "recurring_cost_occurrences"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "other_payments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "other_payments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "other_payments"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "closing_payment_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "closing_payment_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "closing_payment_lines"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "cash_closings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "cash_closings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "cash_closings"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "cash_closing_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "cash_closing_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "cash_closing_lines"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "manual_revenues" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "manual_revenues" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "manual_revenues"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "finance_branch_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "finance_branch_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "finance_branch_settings"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "cash_closing_reminders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "cash_closing_reminders" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "cash_closing_reminders"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "finance_documents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "finance_documents" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "finance_documents"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Arka plan işi (beklenen sabit maliyet üretimi, eksik gün sonu hatırlatması) hangi
-- hesaplara bakacağını bilsin. Yalnızca hesap kimliklerini döner; içerik her
-- hesabın kendi bağlamında okunur.
CREATE FUNCTION finance_account_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT m.account_id FROM account_modules m WHERE m.module = 'FINANCE' AND m.enabled
$$;
REVOKE ALL ON FUNCTION finance_account_ids() FROM PUBLIC;

-- Yeni izinler mevcut rollere (bkz. 20270103000000_blind_count). Modül (FINANCE)
-- yeni ve eski bütün hesaplarda kapalı başlar; izinler modül açılınca etkin olur.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, p.scope::"PermissionScope"
FROM "roles" r
JOIN (VALUES
  ('OWNER', 'FINANCE_VIEW', 'ACCOUNT'),
  ('OWNER', 'FINANCE_MANAGE', 'ACCOUNT'),
  ('OWNER', 'FINANCE_APPROVE', 'ACCOUNT'),
  ('OWNER', 'CASH_CLOSE_SUBMIT', 'ACCOUNT'),
  ('OWNER', 'CASH_CLOSE_EDIT', 'ACCOUNT'),
  ('OWNER', 'CASH_CLOSE_DELETE', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'FINANCE_VIEW', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'FINANCE_MANAGE', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'FINANCE_APPROVE', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'CASH_CLOSE_SUBMIT', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'CASH_CLOSE_EDIT', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'CASH_CLOSE_DELETE', 'BUSINESS'),
  ('BRANCH_MANAGER', 'FINANCE_VIEW', 'BRANCH'),
  ('BRANCH_MANAGER', 'FINANCE_MANAGE', 'BRANCH'),
  ('BRANCH_MANAGER', 'CASH_CLOSE_SUBMIT', 'BRANCH'),
  ('BRANCH_MANAGER', 'CASH_CLOSE_EDIT', 'BRANCH'),
  ('SHIFT_LEAD', 'CASH_CLOSE_SUBMIT', 'BRANCH')
) AS p(template, permission, scope)
  ON (p.template = 'OWNER' AND r."is_owner") OR (p.template <> 'OWNER' AND r."template_key" = p.template)
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
