-- 55. aşama: e-Belge (gelen e-Fatura, entegratör ayarı), fatura satırı eşleşmeleri, sadakat (LOYALTY modülü), satışta müşteri alanı.

-- CreateEnum
CREATE TYPE "IncomingEInvoiceStatus" AS ENUM ('NEW', 'CONVERTED', 'IGNORED');

-- CreateEnum
CREATE TYPE "LoyaltyProgramType" AS ENUM ('STAMP', 'POINTS', 'DISCOUNT');

-- CreateEnum
CREATE TYPE "LoyaltyTxKind" AS ENUM ('EARN', 'REDEEM', 'ADJUST', 'EXPIRE');

-- AlterTable
ALTER TABLE "sales" ADD COLUMN     "customer_ref" TEXT;

-- CreateTable
CREATE TABLE "einvoice_settings" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "provider" TEXT NOT NULL DEFAULT 'NONE',
    "username" TEXT,
    "secret_sealed" TEXT,
    "secret_hint" TEXT,
    "payment_mappings" JSONB NOT NULL DEFAULT '[]',
    "last_test_at" TIMESTAMP(3),
    "last_test_ok" BOOLEAN,
    "last_test_message" TEXT,
    "last_sync_at" TIMESTAMP(3),
    "last_sync_message" TEXT,
    "updated_by_id" UUID,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "einvoice_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incoming_einvoices" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "source" TEXT NOT NULL,
    "provider" TEXT,
    "uuid" TEXT NOT NULL,
    "document_no" TEXT NOT NULL,
    "issue_date" DATE NOT NULL,
    "due_date" DATE,
    "profile" TEXT,
    "type_code" TEXT,
    "sender_tax_id" TEXT NOT NULL,
    "sender_name" TEXT NOT NULL,
    "receiver_tax_id" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'TRY',
    "line_total" INTEGER NOT NULL,
    "tax_total" INTEGER NOT NULL,
    "payable_amount" INTEGER NOT NULL,
    "payment_means" TEXT,
    "note" TEXT,
    "status" "IncomingEInvoiceStatus" NOT NULL DEFAULT 'NEW',
    "party_id" UUID,
    "invoice_id" UUID,
    "payment_id" UUID,
    "converted_at" TIMESTAMP(3),
    "converted_by_name" TEXT,
    "ignored_at" TIMESTAMP(3),
    "ignored_by_name" TEXT,
    "xml" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "incoming_einvoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "incoming_einvoice_lines" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "incoming_id" UUID NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "name" TEXT NOT NULL,
    "seller_code" TEXT,
    "barcode" TEXT,
    "quantity" DECIMAL(14,3) NOT NULL,
    "unit_code" TEXT,
    "unit" TEXT NOT NULL,
    "unit_price" DECIMAL(16,2) NOT NULL,
    "vat_rate" INTEGER NOT NULL,
    "discount" INTEGER NOT NULL DEFAULT 0,
    "line_total" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "incoming_einvoice_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "invoice_line_matches" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "supplier_tax_id" TEXT,
    "line_text" TEXT,
    "text_key" TEXT,
    "barcode" TEXT,
    "supplier_code" TEXT,
    "product_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "multiplier" DECIMAL(18,6) NOT NULL DEFAULT 1,
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "use_count" INTEGER NOT NULL DEFAULT 0,
    "last_used_at" TIMESTAMP(3),
    "archived_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoice_line_matches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_programs" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "type" "LoyaltyProgramType" NOT NULL DEFAULT 'STAMP',
    "active" BOOLEAN NOT NULL DEFAULT false,
    "name" TEXT NOT NULL,
    "stamp_threshold" INTEGER NOT NULL DEFAULT 10,
    "stamp_reward" TEXT NOT NULL DEFAULT 'Ücretsiz ürün',
    "earn_rate_bp" INTEGER NOT NULL DEFAULT 500,
    "min_spend" INTEGER NOT NULL DEFAULT 0,
    "discount_rate_bp" INTEGER NOT NULL DEFAULT 1000,
    "discount_cap" INTEGER,
    "discount_frequency" TEXT NOT NULL DEFAULT 'UNLIMITED',
    "expiry_days" INTEGER,
    "code_format" TEXT NOT NULL DEFAULT 'QR',
    "card_title" TEXT,
    "updated_by_id" UUID,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "loyalty_programs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_members" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "phone_hash" TEXT,
    "consent_at" TIMESTAMP(3) NOT NULL,
    "party_id" UUID,
    "balance" INTEGER NOT NULL DEFAULT 0,
    "earned_total" INTEGER NOT NULL DEFAULT 0,
    "redeemed_total" INTEGER NOT NULL DEFAULT 0,
    "visit_count" INTEGER NOT NULL DEFAULT 0,
    "last_visit_at" TIMESTAMP(3),
    "last_activity_at" TIMESTAMP(3),
    "note" TEXT,
    "archived_at" TIMESTAMP(3),
    "deleted_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "loyalty_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_transactions" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "branch_id" UUID,
    "kind" "LoyaltyTxKind" NOT NULL,
    "points" INTEGER NOT NULL,
    "amount" INTEGER,
    "sale_id" UUID,
    "verified_by" TEXT,
    "note" TEXT,
    "reversed_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loyalty_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loyalty_redeem_codes" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "member_id" UUID NOT NULL,
    "code_hash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "loyalty_redeem_codes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "einvoice_settings_business_id_key" ON "einvoice_settings"("business_id");

-- CreateIndex
CREATE INDEX "einvoice_settings_account_id_idx" ON "einvoice_settings"("account_id");

-- CreateIndex
CREATE INDEX "incoming_einvoices_account_id_idx" ON "incoming_einvoices"("account_id");

-- CreateIndex
CREATE INDEX "incoming_einvoices_business_id_status_issue_date_idx" ON "incoming_einvoices"("business_id", "status", "issue_date");

-- CreateIndex
CREATE INDEX "incoming_einvoices_business_id_sender_tax_id_idx" ON "incoming_einvoices"("business_id", "sender_tax_id");

-- CreateIndex
CREATE UNIQUE INDEX "incoming_einvoices_account_id_id_key" ON "incoming_einvoices"("account_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "incoming_einvoices_business_id_uuid_key" ON "incoming_einvoices"("business_id", "uuid");

-- CreateIndex
CREATE INDEX "incoming_einvoice_lines_account_id_idx" ON "incoming_einvoice_lines"("account_id");

-- CreateIndex
CREATE INDEX "incoming_einvoice_lines_incoming_id_sort_order_idx" ON "incoming_einvoice_lines"("incoming_id", "sort_order");

-- CreateIndex
CREATE INDEX "invoice_line_matches_account_id_idx" ON "invoice_line_matches"("account_id");

-- CreateIndex
CREATE INDEX "invoice_line_matches_business_id_text_key_idx" ON "invoice_line_matches"("business_id", "text_key");

-- CreateIndex
CREATE INDEX "invoice_line_matches_business_id_barcode_idx" ON "invoice_line_matches"("business_id", "barcode");

-- CreateIndex
CREATE INDEX "invoice_line_matches_business_id_supplier_code_idx" ON "invoice_line_matches"("business_id", "supplier_code");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_programs_business_id_key" ON "loyalty_programs"("business_id");

-- CreateIndex
CREATE INDEX "loyalty_programs_account_id_idx" ON "loyalty_programs"("account_id");

-- CreateIndex
CREATE INDEX "loyalty_members_account_id_idx" ON "loyalty_members"("account_id");

-- CreateIndex
CREATE INDEX "loyalty_members_business_id_phone_hash_idx" ON "loyalty_members"("business_id", "phone_hash");

-- CreateIndex
CREATE INDEX "loyalty_members_business_id_name_idx" ON "loyalty_members"("business_id", "name");

-- CreateIndex
CREATE INDEX "loyalty_members_party_id_idx" ON "loyalty_members"("party_id");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_members_account_id_id_key" ON "loyalty_members"("account_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "loyalty_members_business_id_code_key" ON "loyalty_members"("business_id", "code");

-- CreateIndex
CREATE INDEX "loyalty_transactions_account_id_idx" ON "loyalty_transactions"("account_id");

-- CreateIndex
CREATE INDEX "loyalty_transactions_member_id_created_at_idx" ON "loyalty_transactions"("member_id", "created_at");

-- CreateIndex
CREATE INDEX "loyalty_transactions_business_id_created_at_idx" ON "loyalty_transactions"("business_id", "created_at");

-- CreateIndex
CREATE INDEX "loyalty_transactions_sale_id_idx" ON "loyalty_transactions"("sale_id");

-- CreateIndex
CREATE INDEX "loyalty_redeem_codes_account_id_idx" ON "loyalty_redeem_codes"("account_id");

-- CreateIndex
CREATE INDEX "loyalty_redeem_codes_member_id_created_at_idx" ON "loyalty_redeem_codes"("member_id", "created_at");

-- AddForeignKey
ALTER TABLE "einvoice_settings" ADD CONSTRAINT "einvoice_settings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incoming_einvoices" ADD CONSTRAINT "incoming_einvoices_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incoming_einvoice_lines" ADD CONSTRAINT "incoming_einvoice_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "incoming_einvoice_lines" ADD CONSTRAINT "incoming_einvoice_lines_account_id_incoming_id_fkey" FOREIGN KEY ("account_id", "incoming_id") REFERENCES "incoming_einvoices"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoice_line_matches" ADD CONSTRAINT "invoice_line_matches_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_programs" ADD CONSTRAINT "loyalty_programs_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_members" ADD CONSTRAINT "loyalty_members_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_transactions" ADD CONSTRAINT "loyalty_transactions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_transactions" ADD CONSTRAINT "loyalty_transactions_account_id_member_id_fkey" FOREIGN KEY ("account_id", "member_id") REFERENCES "loyalty_members"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_redeem_codes" ADD CONSTRAINT "loyalty_redeem_codes_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loyalty_redeem_codes" ADD CONSTRAINT "loyalty_redeem_codes_account_id_member_id_fkey" FOREIGN KEY ("account_id", "member_id") REFERENCES "loyalty_members"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Bağlantılar (işletme, şube, cari, stok kartı ve birimi). Hesap sınırı bileşik anahtarla korunur.
ALTER TABLE "einvoice_settings" ADD CONSTRAINT "einvoice_settings_business_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "incoming_einvoices" ADD CONSTRAINT "incoming_einvoices_business_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "incoming_einvoices" ADD CONSTRAINT "incoming_einvoices_party_fkey" FOREIGN KEY ("party_id") REFERENCES "ledger_parties"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "incoming_einvoices" ADD CONSTRAINT "incoming_einvoices_invoice_fkey" FOREIGN KEY ("invoice_id") REFERENCES "ledger_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "incoming_einvoices" ADD CONSTRAINT "incoming_einvoices_payment_fkey" FOREIGN KEY ("payment_id") REFERENCES "ledger_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "invoice_line_matches" ADD CONSTRAINT "invoice_line_matches_business_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "invoice_line_matches" ADD CONSTRAINT "invoice_line_matches_product_fkey" FOREIGN KEY ("account_id", "product_id") REFERENCES "stock_products"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "invoice_line_matches" ADD CONSTRAINT "invoice_line_matches_unit_fkey" FOREIGN KEY ("account_id", "unit_id") REFERENCES "stock_units"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "loyalty_programs" ADD CONSTRAINT "loyalty_programs_business_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "loyalty_members" ADD CONSTRAINT "loyalty_members_business_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "loyalty_members" ADD CONSTRAINT "loyalty_members_party_fkey" FOREIGN KEY ("party_id") REFERENCES "ledger_parties"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "loyalty_transactions" ADD CONSTRAINT "loyalty_transactions_branch_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "loyalty_transactions" ADD CONSTRAINT "loyalty_transactions_sale_fkey" FOREIGN KEY ("sale_id") REFERENCES "sales"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Tekillik: aynı tedarikçi + satır adı için tek etkin eşleşme; aynı telefonla tek etkin üye; bir fişe tek etkin kazanım.
CREATE UNIQUE INDEX "invoice_line_matches_active_text_key" ON "invoice_line_matches" ("business_id", COALESCE("supplier_tax_id", ''), "text_key") WHERE "archived_at" IS NULL AND "text_key" IS NOT NULL;
CREATE UNIQUE INDEX "loyalty_members_active_phone_key" ON "loyalty_members" ("business_id", "phone_hash") WHERE "deleted_at" IS NULL AND "phone_hash" IS NOT NULL;
CREATE UNIQUE INDEX "loyalty_transactions_sale_earn_key" ON "loyalty_transactions" ("sale_id") WHERE "kind" = 'EARN' AND "reversed_at" IS NULL AND "sale_id" IS NOT NULL;
CREATE INDEX "sales_customer_ref_idx" ON "sales" ("business_id", "customer_ref") WHERE "customer_ref" IS NOT NULL;

-- Satır düzeyi güvenlik: her tablo yalnızca kendi hesabının satırlarını görür.
ALTER TABLE "einvoice_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "einvoice_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "einvoice_settings"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "incoming_einvoices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "incoming_einvoices" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "incoming_einvoices"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "incoming_einvoice_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "incoming_einvoice_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "incoming_einvoice_lines"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "invoice_line_matches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invoice_line_matches" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "invoice_line_matches"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "loyalty_programs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "loyalty_programs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "loyalty_programs"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "loyalty_members" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "loyalty_members" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "loyalty_members"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "loyalty_transactions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "loyalty_transactions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "loyalty_transactions"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "loyalty_redeem_codes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "loyalty_redeem_codes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "loyalty_redeem_codes"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Hazır rollerin yeni yetkileri (mevcut hesaplara da eklenir).
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, p.scope::"PermissionScope"
FROM "roles" r
JOIN (VALUES
  ('OWNER', 'LOYALTY_MANAGE', 'ACCOUNT'),
  ('OWNER', 'LOYALTY_OPERATE', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'LOYALTY_MANAGE', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'LOYALTY_OPERATE', 'BUSINESS'),
  ('BRANCH_MANAGER', 'LOYALTY_MANAGE', 'BRANCH'),
  ('BRANCH_MANAGER', 'LOYALTY_OPERATE', 'BRANCH'),
  ('SHIFT_LEAD', 'LOYALTY_OPERATE', 'BRANCH'),
  ('STAFF', 'LOYALTY_OPERATE', 'BRANCH')
) AS p(template, permission, scope)
  ON (p.template = 'OWNER' AND r."is_owner") OR (p.template <> 'OWNER' AND r."template_key" = p.template)
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
