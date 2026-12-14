-- POS-5: ödeme, hesap bölme, iade (docs/pos-5.md).
-- Ödeme türleri (mobil, cari, sadakat, ödenmez, personel puanı), yöntem
-- bayrakları (sağlayıcı, hızlı ödeme, kısayol, sadakat izni, bahşiş), parçalı
-- ödeme ve durum, kalem payları, bahşiş, iade belgesi, cari hareketleri,
-- personel puanı, yeni yetkiler.
ALTER TYPE "SalePaymentMethod" ADD VALUE 'MOBILE';
ALTER TYPE "SalePaymentMethod" ADD VALUE 'ACCOUNT';
ALTER TYPE "SalePaymentMethod" ADD VALUE 'LOYALTY';
ALTER TYPE "SalePaymentMethod" ADD VALUE 'UNPAID';
ALTER TYPE "SalePaymentMethod" ADD VALUE 'STAFF_POINTS';

-- AlterTable
ALTER TABLE "ledger_parties" ADD COLUMN     "allow_negative" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "credit_limit" INTEGER,
ADD COLUMN     "pos_account" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "pos_menu_items" ADD COLUMN     "staff_allowed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "staff_points" INTEGER;

-- AlterTable
ALTER TABLE "pos_menu_item_prices" ADD COLUMN     "staff_points" INTEGER;

-- AlterTable
ALTER TABLE "pos_payment_methods" ADD COLUMN     "allow_tip" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "fast_payment" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "loyalty_allowed" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "provider" TEXT,
ADD COLUMN     "shortcut_key" TEXT;

-- AlterTable
ALTER TABLE "pos_tickets" ADD COLUMN     "party_id" UUID,
ADD COLUMN     "pending_total" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "refunded_total" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "reopen_count" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "reopened_at" TIMESTAMP(3),
ADD COLUMN     "split" JSONB,
ADD COLUMN     "tip_total" INTEGER NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "pos_ticket_lines" ADD COLUMN     "paid_amount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "paid_quantity" DECIMAL(12,3) NOT NULL DEFAULT 0,
ADD COLUMN     "refunded_quantity" DECIMAL(12,3) NOT NULL DEFAULT 0;

-- AlterTable
ALTER TABLE "pos_ticket_payments" ADD COLUMN     "allocation" JSONB,
ADD COLUMN     "approval_id" UUID,
ADD COLUMN     "auth_code" TEXT,
ADD COLUMN     "bank_name" TEXT,
ADD COLUMN     "card_last4" TEXT,
ADD COLUMN     "edits" JSONB,
ADD COLUMN     "failure_code" TEXT,
ADD COLUMN     "failure_message" TEXT,
ADD COLUMN     "line_shares" JSONB,
ADD COLUMN     "loyalty_member_id" UUID,
ADD COLUMN     "loyalty_tx_id" UUID,
ADD COLUMN     "mode" TEXT NOT NULL DEFAULT 'FULL',
ADD COLUMN     "note" TEXT,
ADD COLUMN     "party_id" UUID,
ADD COLUMN     "provider" TEXT,
ADD COLUMN     "reason" TEXT,
ADD COLUMN     "reference_no" TEXT,
ADD COLUMN     "refunded_amount" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "requested_at" TIMESTAMP(3),
ADD COLUMN     "settled_at" TIMESTAMP(3),
ADD COLUMN     "source" TEXT NOT NULL DEFAULT 'MANUAL',
ADD COLUMN     "split_label" TEXT,
ADD COLUMN     "split_of" INTEGER,
ADD COLUMN     "split_part" INTEGER,
ADD COLUMN     "staff_membership_id" UUID,
ADD COLUMN     "staff_name" TEXT,
ADD COLUMN     "status" TEXT NOT NULL DEFAULT 'SUCCESS',
ADD COLUMN     "terminal_tx_id" TEXT,
ADD COLUMN     "tip" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "void_note" TEXT,
ADD COLUMN     "void_reason" TEXT,
ADD COLUMN     "voided_at" TIMESTAMP(3),
ADD COLUMN     "voided_by_name" TEXT;

-- AlterTable
ALTER TABLE "pos_ops_policies" ADD COLUMN     "accounts_enabled" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "branch_staff_points" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "exclude_account_from_avg" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "exclude_treat_from_avg" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "staff_no_free_extras" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "tip_distribution" TEXT NOT NULL DEFAULT 'TAKER';

-- CreateTable
CREATE TABLE "pos_refunds" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "seq" INTEGER NOT NULL,
    "kind" TEXT NOT NULL,
    "lines" JSONB NOT NULL,
    "amount" INTEGER NOT NULL,
    "payments" JSONB NOT NULL,
    "restock" BOOLEAN NOT NULL DEFAULT true,
    "reason" TEXT NOT NULL,
    "note" TEXT,
    "by_membership_id" UUID,
    "by_name" TEXT NOT NULL,
    "terminal_id" UUID,
    "approval_id" UUID,
    "sale_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_refunds_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_account_entries" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "party_id" UUID NOT NULL,
    "branch_id" UUID,
    "kind" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "method" TEXT,
    "ticket_id" UUID,
    "ticket_number" INTEGER,
    "payment_id" UUID,
    "sale_id" UUID,
    "note" TEXT,
    "by_membership_id" UUID,
    "by_name" TEXT NOT NULL,
    "terminal_id" UUID,
    "business_date" DATE,
    "reversed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_account_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_staff_points" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "balance" INTEGER NOT NULL DEFAULT 0,
    "daily_points" INTEGER NOT NULL DEFAULT 0,
    "daily_used" INTEGER NOT NULL DEFAULT 0,
    "daily_date" DATE,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_staff_points_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_staff_point_txs" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID,
    "membership_id" UUID NOT NULL,
    "staff_name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "points" INTEGER NOT NULL,
    "daily_points" INTEGER NOT NULL DEFAULT 0,
    "ticket_id" UUID,
    "ticket_number" INTEGER,
    "payment_id" UUID,
    "items" JSONB,
    "amount" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    "by_name" TEXT NOT NULL,
    "reversed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_staff_point_txs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_staff_point_logs" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID,
    "menu_item_id" UUID NOT NULL,
    "item_name" TEXT NOT NULL,
    "from_points" INTEGER,
    "to_points" INTEGER,
    "from_allowed" BOOLEAN,
    "to_allowed" BOOLEAN,
    "by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_staff_point_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_staff_purchases" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "terminal_id" UUID,
    "token_hash" TEXT NOT NULL,
    "items" JSONB NOT NULL,
    "points" INTEGER NOT NULL,
    "amount" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "membership_id" UUID,
    "staff_name" TEXT,
    "payment_id" UUID,
    "requested_by_name" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_staff_purchases_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "pos_refunds_account_id_idx" ON "pos_refunds"("account_id");

-- CreateIndex
CREATE INDEX "pos_refunds_branch_id_created_at_idx" ON "pos_refunds"("branch_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "pos_refunds_ticket_id_seq_key" ON "pos_refunds"("ticket_id", "seq");

-- CreateIndex
CREATE INDEX "pos_account_entries_account_id_idx" ON "pos_account_entries"("account_id");

-- CreateIndex
CREATE INDEX "pos_account_entries_party_id_created_at_idx" ON "pos_account_entries"("party_id", "created_at");

-- CreateIndex
CREATE INDEX "pos_account_entries_business_id_created_at_idx" ON "pos_account_entries"("business_id", "created_at");

-- CreateIndex
CREATE INDEX "pos_staff_points_account_id_idx" ON "pos_staff_points"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_staff_points_business_id_membership_id_key" ON "pos_staff_points"("business_id", "membership_id");

-- CreateIndex
CREATE INDEX "pos_staff_point_txs_account_id_idx" ON "pos_staff_point_txs"("account_id");

-- CreateIndex
CREATE INDEX "pos_staff_point_txs_business_id_created_at_idx" ON "pos_staff_point_txs"("business_id", "created_at");

-- CreateIndex
CREATE INDEX "pos_staff_point_txs_membership_id_created_at_idx" ON "pos_staff_point_txs"("membership_id", "created_at");

-- CreateIndex
CREATE INDEX "pos_staff_point_logs_account_id_idx" ON "pos_staff_point_logs"("account_id");

-- CreateIndex
CREATE INDEX "pos_staff_point_logs_business_id_created_at_idx" ON "pos_staff_point_logs"("business_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "pos_staff_purchases_token_hash_key" ON "pos_staff_purchases"("token_hash");

-- CreateIndex
CREATE INDEX "pos_staff_purchases_account_id_idx" ON "pos_staff_purchases"("account_id");

-- CreateIndex
CREATE INDEX "pos_staff_purchases_ticket_id_idx" ON "pos_staff_purchases"("ticket_id");

-- CreateIndex
CREATE INDEX "pos_ticket_payments_status_requested_at_idx" ON "pos_ticket_payments"("status", "requested_at");

-- CreateIndex
CREATE INDEX "pos_ticket_payments_party_id_idx" ON "pos_ticket_payments"("party_id");

-- AddForeignKey
ALTER TABLE "pos_refunds" ADD CONSTRAINT "pos_refunds_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_refunds" ADD CONSTRAINT "pos_refunds_account_id_ticket_id_fkey" FOREIGN KEY ("account_id", "ticket_id") REFERENCES "pos_tickets"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_account_entries" ADD CONSTRAINT "pos_account_entries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_account_entries" ADD CONSTRAINT "pos_account_entries_account_id_party_id_fkey" FOREIGN KEY ("account_id", "party_id") REFERENCES "ledger_parties"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_staff_points" ADD CONSTRAINT "pos_staff_points_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_staff_point_txs" ADD CONSTRAINT "pos_staff_point_txs_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_staff_point_logs" ADD CONSTRAINT "pos_staff_point_logs_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_staff_purchases" ADD CONSTRAINT "pos_staff_purchases_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "pos_refunds" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_refunds" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pos_refunds" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "pos_account_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_account_entries" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pos_account_entries" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "pos_staff_points" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_staff_points" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pos_staff_points" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "pos_staff_point_txs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_staff_point_txs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pos_staff_point_txs" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "pos_staff_point_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_staff_point_logs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pos_staff_point_logs" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "pos_staff_purchases" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_staff_purchases" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pos_staff_purchases" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- İade belgesi ve personel puan hareketi değiştirilemez (geri alma ayrı hareket ya da reversedAt ile).
CREATE TRIGGER pos_refunds_immutable BEFORE UPDATE ON "pos_refunds" FOR EACH ROW WHEN (OLD.sale_id IS NOT NULL) EXECUTE FUNCTION pos_immutable_row();

-- Hazır rollerin yeni yetkileri (mevcut hesaplara da eklenir). Ödeme alma
-- (POS_TAKE_PAYMENT) bugün satış yapabilen her role verilir: davranış değişmez.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, p.scope::"PermissionScope"
FROM "roles" r
JOIN (VALUES
  ('OWNER', 'POS_TAKE_PAYMENT', 'ACCOUNT'), ('OWNER', 'POS_PAYMENT_VOID', 'ACCOUNT'), ('OWNER', 'POS_PAYMENT_EDIT', 'ACCOUNT'),
  ('OWNER', 'POS_REFUND', 'ACCOUNT'), ('OWNER', 'POS_UNPAID', 'ACCOUNT'), ('OWNER', 'POS_LOYALTY', 'ACCOUNT'),
  ('OWNER', 'POS_ACCOUNT_MANAGE', 'ACCOUNT'), ('OWNER', 'POS_REOPEN', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'POS_TAKE_PAYMENT', 'BUSINESS'), ('BUSINESS_MANAGER', 'POS_PAYMENT_VOID', 'BUSINESS'), ('BUSINESS_MANAGER', 'POS_PAYMENT_EDIT', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'POS_REFUND', 'BUSINESS'), ('BUSINESS_MANAGER', 'POS_UNPAID', 'BUSINESS'), ('BUSINESS_MANAGER', 'POS_LOYALTY', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'POS_ACCOUNT_MANAGE', 'BUSINESS'), ('BUSINESS_MANAGER', 'POS_REOPEN', 'BUSINESS'),
  ('BRANCH_MANAGER', 'POS_TAKE_PAYMENT', 'BRANCH'), ('BRANCH_MANAGER', 'POS_PAYMENT_VOID', 'BRANCH'), ('BRANCH_MANAGER', 'POS_PAYMENT_EDIT', 'BRANCH'),
  ('BRANCH_MANAGER', 'POS_REFUND', 'BRANCH'), ('BRANCH_MANAGER', 'POS_UNPAID', 'BRANCH'), ('BRANCH_MANAGER', 'POS_LOYALTY', 'BRANCH'),
  ('BRANCH_MANAGER', 'POS_ACCOUNT_MANAGE', 'BRANCH'), ('BRANCH_MANAGER', 'POS_REOPEN', 'BRANCH'),
  ('SHIFT_LEAD', 'POS_TAKE_PAYMENT', 'BRANCH'), ('SHIFT_LEAD', 'POS_LOYALTY', 'BRANCH')
) AS p(template, permission, scope)
  ON (p.template = 'OWNER' AND r."is_owner") OR (p.template <> 'OWNER' AND r."template_key" = p.template)
ON CONFLICT ("role_id", "permission") DO NOTHING;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), rp."account_id", rp."role_id", 'POS_TAKE_PAYMENT', rp."scope"
FROM "role_permissions" rp WHERE rp."permission" = 'POS_SELL'
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
