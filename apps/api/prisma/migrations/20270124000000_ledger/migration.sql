-- 48. aşama: cari kartlar (tedarikçi, müşteri işletme), faturalar, kalemler, eşleme, etiketler, KDV grupları.
-- CreateEnum
CREATE TYPE "LedgerTagDirection" AS ENUM ('BOTH', 'INCOME', 'EXPENSE');

-- CreateEnum
CREATE TYPE "LedgerTagOwner" AS ENUM ('PARTY', 'INVOICE', 'INVOICE_LINE', 'EXPENSE', 'RECURRING_COST');

-- CreateEnum
CREATE TYPE "LedgerInvoiceKind" AS ENUM ('SALES', 'PURCHASE', 'PAYMENT', 'DISPATCH', 'COLLECTION');

-- CreateEnum
CREATE TYPE "LedgerInvoiceStatus" AS ENUM ('DRAFT', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "LedgerPartyType" AS ENUM ('SUPPLIER', 'CUSTOMER', 'BRANCH');

-- AlterEnum
ALTER TYPE "ExpenseSource" ADD VALUE 'INVOICE';

-- AlterEnum
ALTER TYPE "FinanceDocumentOwner" ADD VALUE 'INVOICE';

-- AlterTable
ALTER TABLE "expenses" ADD COLUMN     "invoice_id" UUID,
ADD COLUMN     "supplier_id" UUID;

-- AlterTable
ALTER TABLE "recurring_costs" ADD COLUMN     "supplier_id" UUID;

-- CreateTable
CREATE TABLE "ledger_parties" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "is_supplier" BOOLEAN NOT NULL DEFAULT false,
    "is_customer" BOOLEAN NOT NULL DEFAULT false,
    "contact_name" TEXT,
    "phone" TEXT,
    "fax" TEXT,
    "email" TEXT,
    "address" TEXT,
    "city" TEXT,
    "tax_office" TEXT,
    "tax_id" TEXT,
    "iban" TEXT,
    "payment_term_days" INTEGER,
    "note" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ledger_parties_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_tags" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "direction" "LedgerTagDirection" NOT NULL DEFAULT 'BOTH',
    "color" TEXT NOT NULL DEFAULT 'green',
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ledger_tags_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_tag_links" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "tag_id" UUID NOT NULL,
    "owner_type" "LedgerTagOwner" NOT NULL,
    "owner_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_tag_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "vat_groups" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "rate" INTEGER NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "system_key" TEXT,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "vat_groups_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_invoices" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "kind" "LedgerInvoiceKind" NOT NULL,
    "status" "LedgerInvoiceStatus" NOT NULL DEFAULT 'DRAFT',
    "is_return" BOOLEAN NOT NULL DEFAULT false,
    "party_type" "LedgerPartyType" NOT NULL,
    "party_id" UUID,
    "counter_branch_id" UUID,
    "document_no" TEXT NOT NULL,
    "document_date" DATE NOT NULL,
    "due_date" DATE,
    "description" TEXT,
    "payment_method" "ExpensePaymentMethod",
    "expense_category_id" UUID,
    "subtotal" INTEGER NOT NULL DEFAULT 0,
    "line_discount_total" INTEGER NOT NULL DEFAULT 0,
    "discount" INTEGER NOT NULL DEFAULT 0,
    "otv_total" INTEGER NOT NULL DEFAULT 0,
    "shipping" INTEGER NOT NULL DEFAULT 0,
    "shipping_vat_rate" INTEGER NOT NULL DEFAULT 20,
    "shipping_vat" INTEGER NOT NULL DEFAULT 0,
    "vat_total" INTEGER NOT NULL DEFAULT 0,
    "rounding" INTEGER NOT NULL DEFAULT 0,
    "grand_total" INTEGER NOT NULL DEFAULT 0,
    "vat_breakdown" JSONB NOT NULL DEFAULT '[]',
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "updated_by_id" UUID,
    "updated_by_name" TEXT,
    "submitted_at" TIMESTAMP(3),
    "submitted_by_id" UUID,
    "submitted_by_name" TEXT,
    "decided_at" TIMESTAMP(3),
    "decided_by_id" UUID,
    "decided_by_name" TEXT,
    "decision_reason" TEXT,
    "deleted_at" TIMESTAMP(3),
    "deleted_by_id" UUID,
    "deleted_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ledger_invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_invoice_lines" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "product_name" TEXT NOT NULL,
    "quantity" DECIMAL(14,3) NOT NULL,
    "unit" TEXT NOT NULL,
    "unit_price" DECIMAL(16,2) NOT NULL,
    "vat_included" BOOLEAN NOT NULL DEFAULT false,
    "vat_rate" INTEGER NOT NULL,
    "vat_group_id" UUID,
    "gross" INTEGER NOT NULL,
    "discount" INTEGER NOT NULL DEFAULT 0,
    "net" INTEGER NOT NULL,
    "discount_share" INTEGER NOT NULL DEFAULT 0,
    "otv" INTEGER NOT NULL DEFAULT 0,
    "base" INTEGER NOT NULL,
    "vat" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_invoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ledger_allocations" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "amount" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ledger_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ledger_parties_account_id_idx" ON "ledger_parties"("account_id");

-- CreateIndex
CREATE INDEX "ledger_parties_business_id_name_idx" ON "ledger_parties"("business_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_parties_account_id_id_key" ON "ledger_parties"("account_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_parties_business_id_tax_id_key" ON "ledger_parties"("business_id", "tax_id");

-- CreateIndex
CREATE INDEX "ledger_tags_account_id_idx" ON "ledger_tags"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_tags_account_id_id_key" ON "ledger_tags"("account_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_tags_business_id_name_key" ON "ledger_tags"("business_id", "name");

-- CreateIndex
CREATE INDEX "ledger_tag_links_account_id_idx" ON "ledger_tag_links"("account_id");

-- CreateIndex
CREATE INDEX "ledger_tag_links_owner_type_owner_id_idx" ON "ledger_tag_links"("owner_type", "owner_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_tag_links_tag_id_owner_type_owner_id_key" ON "ledger_tag_links"("tag_id", "owner_type", "owner_id");

-- CreateIndex
CREATE INDEX "vat_groups_account_id_idx" ON "vat_groups"("account_id");

-- CreateIndex
CREATE INDEX "vat_groups_business_id_idx" ON "vat_groups"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "vat_groups_account_id_id_key" ON "vat_groups"("account_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "vat_groups_business_id_system_key_key" ON "vat_groups"("business_id", "system_key");

-- CreateIndex
CREATE INDEX "ledger_invoices_account_id_idx" ON "ledger_invoices"("account_id");

-- CreateIndex
CREATE INDEX "ledger_invoices_branch_id_document_date_idx" ON "ledger_invoices"("branch_id", "document_date");

-- CreateIndex
CREATE INDEX "ledger_invoices_party_id_document_date_idx" ON "ledger_invoices"("party_id", "document_date");

-- CreateIndex
CREATE INDEX "ledger_invoices_business_id_status_idx" ON "ledger_invoices"("business_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_invoices_account_id_id_key" ON "ledger_invoices"("account_id", "id");

-- CreateIndex
CREATE INDEX "ledger_invoice_lines_account_id_idx" ON "ledger_invoice_lines"("account_id");

-- CreateIndex
CREATE INDEX "ledger_invoice_lines_invoice_id_sort_order_idx" ON "ledger_invoice_lines"("invoice_id", "sort_order");

-- CreateIndex
CREATE INDEX "ledger_invoice_lines_account_id_product_name_idx" ON "ledger_invoice_lines"("account_id", "product_name");

-- CreateIndex
CREATE INDEX "ledger_allocations_account_id_idx" ON "ledger_allocations"("account_id");

-- CreateIndex
CREATE INDEX "ledger_allocations_invoice_id_idx" ON "ledger_allocations"("invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "ledger_allocations_payment_id_invoice_id_key" ON "ledger_allocations"("payment_id", "invoice_id");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_invoice_id_key" ON "expenses"("invoice_id");

-- CreateIndex
CREATE INDEX "expenses_supplier_id_idx" ON "expenses"("supplier_id");

-- CreateIndex
CREATE INDEX "recurring_costs_supplier_id_idx" ON "recurring_costs"("supplier_id");

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "ledger_parties"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "ledger_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recurring_costs" ADD CONSTRAINT "recurring_costs_supplier_id_fkey" FOREIGN KEY ("supplier_id") REFERENCES "ledger_parties"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_parties" ADD CONSTRAINT "ledger_parties_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_parties" ADD CONSTRAINT "ledger_parties_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_tags" ADD CONSTRAINT "ledger_tags_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_tags" ADD CONSTRAINT "ledger_tags_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_tag_links" ADD CONSTRAINT "ledger_tag_links_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_tag_links" ADD CONSTRAINT "ledger_tag_links_account_id_tag_id_fkey" FOREIGN KEY ("account_id", "tag_id") REFERENCES "ledger_tags"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vat_groups" ADD CONSTRAINT "vat_groups_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vat_groups" ADD CONSTRAINT "vat_groups_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_invoices" ADD CONSTRAINT "ledger_invoices_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_invoices" ADD CONSTRAINT "ledger_invoices_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_invoices" ADD CONSTRAINT "ledger_invoices_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_invoices" ADD CONSTRAINT "ledger_invoices_party_id_fkey" FOREIGN KEY ("party_id") REFERENCES "ledger_parties"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_invoices" ADD CONSTRAINT "ledger_invoices_counter_branch_id_fkey" FOREIGN KEY ("counter_branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_invoice_lines" ADD CONSTRAINT "ledger_invoice_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_invoice_lines" ADD CONSTRAINT "ledger_invoice_lines_account_id_invoice_id_fkey" FOREIGN KEY ("account_id", "invoice_id") REFERENCES "ledger_invoices"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_invoice_lines" ADD CONSTRAINT "ledger_invoice_lines_vat_group_id_fkey" FOREIGN KEY ("vat_group_id") REFERENCES "vat_groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_allocations" ADD CONSTRAINT "ledger_allocations_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_allocations" ADD CONSTRAINT "ledger_allocations_account_id_payment_id_fkey" FOREIGN KEY ("account_id", "payment_id") REFERENCES "ledger_invoices"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ledger_allocations" ADD CONSTRAINT "ledger_allocations_account_id_invoice_id_fkey" FOREIGN KEY ("account_id", "invoice_id") REFERENCES "ledger_invoices"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı: satır düzeyi güvenlik.
ALTER TABLE "ledger_parties" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ledger_parties" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ledger_parties"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "ledger_tags" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ledger_tags" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ledger_tags"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "ledger_tag_links" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ledger_tag_links" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ledger_tag_links"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "vat_groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "vat_groups" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "vat_groups"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "ledger_invoices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ledger_invoices" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ledger_invoices"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "ledger_invoice_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ledger_invoice_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ledger_invoice_lines"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "ledger_allocations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ledger_allocations" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ledger_allocations"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Tutar ve durum bütünlüğü.
ALTER TABLE "ledger_parties" ADD CONSTRAINT "ledger_parties_role_check" CHECK ("is_supplier" OR "is_customer");
ALTER TABLE "ledger_invoices" ADD CONSTRAINT "ledger_invoices_party_check"
  CHECK (("party_type" = 'BRANCH' AND "party_id" IS NULL) OR ("party_type" <> 'BRANCH' AND "counter_branch_id" IS NULL));
ALTER TABLE "ledger_allocations" ADD CONSTRAINT "ledger_allocations_amount_check" CHECK ("amount" > 0);
ALTER TABLE "vat_groups" ADD CONSTRAINT "vat_groups_rate_check" CHECK ("rate" BETWEEN 0 AND 100);

-- 47. aşamada serbest metin yazılan tedarikçi adları kartlara 48. aşamada bağlanır:
-- kart açılınca aynı adlı gider ve sabit maliyetler servis tarafından eşlenir.

-- Yeni izinler mevcut rollere (bkz. 20270123000000_finance). FINANCE modülü kapalıyken etkisizdir.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, p.scope::"PermissionScope"
FROM "roles" r
JOIN (VALUES
  ('OWNER', 'INVOICE_CREATE', 'ACCOUNT'),
  ('OWNER', 'INVOICE_APPROVE', 'ACCOUNT'),
  ('OWNER', 'INVOICE_DELETE', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'INVOICE_CREATE', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'INVOICE_APPROVE', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'INVOICE_DELETE', 'BUSINESS'),
  ('BRANCH_MANAGER', 'INVOICE_CREATE', 'BRANCH')
) AS p(template, permission, scope)
  ON (p.template = 'OWNER' AND r."is_owner") OR (p.template <> 'OWNER' AND r."template_key" = p.template)
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
