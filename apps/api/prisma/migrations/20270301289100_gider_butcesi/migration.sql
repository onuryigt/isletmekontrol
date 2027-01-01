-- Gider kaleminin aylık bütçesi: `from_month`dan başlayarak yeni satıra kadar geçerli; `amount` boşsa bütçe kaldırılmıştır.
-- Eski sürüm okumaz ve yazmaz.
CREATE TABLE "expense_budgets" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "category_id" UUID NOT NULL,
    "from_month" DATE NOT NULL,
    "amount" INTEGER,
    "notified_month" DATE,
    "notified_level" INTEGER NOT NULL DEFAULT 0,
    "updated_by_id" UUID,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "expense_budgets_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "expense_budgets_amount_check" CHECK ("amount" > 0)
);

CREATE UNIQUE INDEX "expense_budgets_account_id_branch_id_category_id_from_month_key" ON "expense_budgets"("account_id", "branch_id", "category_id", "from_month");

ALTER TABLE "expense_budgets" ADD CONSTRAINT "expense_budgets_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "expense_budgets" ADD CONSTRAINT "expense_budgets_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "expense_budgets" ADD CONSTRAINT "expense_budgets_account_id_category_id_fkey" FOREIGN KEY ("account_id", "category_id") REFERENCES "expense_categories"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "expense_budgets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "expense_budgets" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "expense_budgets" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
