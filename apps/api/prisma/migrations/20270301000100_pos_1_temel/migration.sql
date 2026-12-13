-- POS-1: satış ekranı temeli (docs/pos-1.md). Terminal, personel PIN'i, satış
-- kataloğu, şube fiyatı, ödeme yöntemleri, adisyon ve olay günlüğü.

-- CreateEnum
CREATE TYPE "PosTicketStatus" AS ENUM ('OPEN', 'PAID', 'CANCELLED');

-- AlterEnum
ALTER TYPE "SalesSourceKind" ADD VALUE 'POS';

-- CreateTable
CREATE TABLE "pos_terminals" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "token_prefix" TEXT,
    "token_hash" TEXT,
    "pairing_code_hash" TEXT,
    "pairing_expires_at" TIMESTAMP(3),
    "paired_at" TIMESTAMP(3),
    "last_seen_at" TIMESTAMP(3),
    "last_staff_name" TEXT,
    "created_by_id" UUID,
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_terminals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_staff_pins" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "pin_hash" TEXT NOT NULL,
    "failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMP(3),
    "set_by_name" TEXT,
    "last_used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_staff_pins_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_menu_categories" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "color" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "product_category_id" UUID,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_menu_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_menu_items" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "menu_category_id" UUID,
    "product_category_id" UUID,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "barcode" TEXT,
    "product_key" TEXT NOT NULL,
    "price" INTEGER NOT NULL,
    "tax_rate_bp" INTEGER NOT NULL DEFAULT 1000,
    "color" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "archived_at" TIMESTAMP(3),
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_menu_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_menu_item_prices" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "price" INTEGER,
    "available" BOOLEAN NOT NULL DEFAULT true,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_menu_item_prices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_payment_methods" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "kind" "SalePaymentMethod" NOT NULL,
    "name" TEXT NOT NULL,
    "closing_line_id" UUID,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_payment_methods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_tickets" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "terminal_id" UUID,
    "number" INTEGER NOT NULL,
    "status" "PosTicketStatus" NOT NULL DEFAULT 'OPEN',
    "version" INTEGER NOT NULL DEFAULT 1,
    "order_type" TEXT NOT NULL DEFAULT 'TAKEAWAY',
    "opened_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "opened_by_membership_id" UUID,
    "opened_by_name" TEXT NOT NULL,
    "closed_at" TIMESTAMP(3),
    "closed_by_name" TEXT,
    "sale_id" UUID,
    "business_date" DATE,
    "total" INTEGER NOT NULL DEFAULT 0,
    "tax_total" INTEGER NOT NULL DEFAULT 0,
    "paid_total" INTEGER NOT NULL DEFAULT 0,
    "change_given" INTEGER NOT NULL DEFAULT 0,
    "customer_ref" TEXT,
    "customer_label" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_tickets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_ticket_lines" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "menu_item_id" UUID,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "product_key" TEXT NOT NULL,
    "category_name" TEXT,
    "tax_rate_bp" INTEGER NOT NULL,
    "unit_price" INTEGER NOT NULL,
    "quantity" DECIMAL(12,3) NOT NULL,
    "total" INTEGER NOT NULL,
    "note" TEXT,
    "added_by_membership_id" UUID,
    "added_by_name" TEXT NOT NULL,
    "removed_at" TIMESTAMP(3),
    "removed_by_name" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_ticket_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_ticket_payments" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "payment_method_id" UUID,
    "kind" "SalePaymentMethod" NOT NULL,
    "name" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "tendered" INTEGER,
    "change" INTEGER NOT NULL DEFAULT 0,
    "taken_by_membership_id" UUID,
    "taken_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_ticket_payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_ticket_events" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "ticket_id" UUID NOT NULL,
    "client_op_id" UUID,
    "type" TEXT NOT NULL,
    "payload" JSONB,
    "version_after" INTEGER NOT NULL,
    "terminal_id" UUID,
    "membership_id" UUID,
    "actor_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_ticket_events_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "pos_terminals_token_hash_key" ON "pos_terminals"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "pos_terminals_pairing_code_hash_key" ON "pos_terminals"("pairing_code_hash");

-- CreateIndex
CREATE INDEX "pos_terminals_account_id_idx" ON "pos_terminals"("account_id");

-- CreateIndex
CREATE INDEX "pos_terminals_branch_id_idx" ON "pos_terminals"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_terminals_account_id_id_key" ON "pos_terminals"("account_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_staff_pins_membership_id_key" ON "pos_staff_pins"("membership_id");

-- CreateIndex
CREATE INDEX "pos_staff_pins_account_id_idx" ON "pos_staff_pins"("account_id");

-- CreateIndex
CREATE INDEX "pos_menu_categories_account_id_idx" ON "pos_menu_categories"("account_id");

-- CreateIndex
CREATE INDEX "pos_menu_categories_business_id_idx" ON "pos_menu_categories"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_menu_categories_account_id_id_key" ON "pos_menu_categories"("account_id", "id");

-- CreateIndex
CREATE INDEX "pos_menu_items_account_id_idx" ON "pos_menu_items"("account_id");

-- CreateIndex
CREATE INDEX "pos_menu_items_business_id_barcode_idx" ON "pos_menu_items"("business_id", "barcode");

-- CreateIndex
CREATE UNIQUE INDEX "pos_menu_items_account_id_id_key" ON "pos_menu_items"("account_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_menu_items_business_id_product_key_key" ON "pos_menu_items"("business_id", "product_key");

-- CreateIndex
CREATE INDEX "pos_menu_item_prices_account_id_idx" ON "pos_menu_item_prices"("account_id");

-- CreateIndex
CREATE INDEX "pos_menu_item_prices_branch_id_idx" ON "pos_menu_item_prices"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_menu_item_prices_item_id_branch_id_key" ON "pos_menu_item_prices"("item_id", "branch_id");

-- CreateIndex
CREATE INDEX "pos_payment_methods_account_id_idx" ON "pos_payment_methods"("account_id");

-- CreateIndex
CREATE INDEX "pos_payment_methods_business_id_idx" ON "pos_payment_methods"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_payment_methods_account_id_id_key" ON "pos_payment_methods"("account_id", "id");

-- CreateIndex
CREATE INDEX "pos_tickets_account_id_idx" ON "pos_tickets"("account_id");

-- CreateIndex
CREATE INDEX "pos_tickets_branch_id_status_opened_at_idx" ON "pos_tickets"("branch_id", "status", "opened_at");

-- CreateIndex
CREATE UNIQUE INDEX "pos_tickets_account_id_id_key" ON "pos_tickets"("account_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_tickets_branch_id_number_key" ON "pos_tickets"("branch_id", "number");

-- CreateIndex
CREATE INDEX "pos_ticket_lines_account_id_idx" ON "pos_ticket_lines"("account_id");

-- CreateIndex
CREATE INDEX "pos_ticket_lines_ticket_id_idx" ON "pos_ticket_lines"("ticket_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_ticket_lines_account_id_id_key" ON "pos_ticket_lines"("account_id", "id");

-- CreateIndex
CREATE INDEX "pos_ticket_payments_account_id_idx" ON "pos_ticket_payments"("account_id");

-- CreateIndex
CREATE INDEX "pos_ticket_payments_ticket_id_idx" ON "pos_ticket_payments"("ticket_id");

-- CreateIndex
CREATE INDEX "pos_ticket_events_account_id_idx" ON "pos_ticket_events"("account_id");

-- CreateIndex
CREATE INDEX "pos_ticket_events_ticket_id_created_at_idx" ON "pos_ticket_events"("ticket_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "pos_ticket_events_account_id_client_op_id_key" ON "pos_ticket_events"("account_id", "client_op_id");

-- AddForeignKey
ALTER TABLE "pos_terminals" ADD CONSTRAINT "pos_terminals_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_terminals" ADD CONSTRAINT "pos_terminals_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_staff_pins" ADD CONSTRAINT "pos_staff_pins_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_staff_pins" ADD CONSTRAINT "pos_staff_pins_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_menu_categories" ADD CONSTRAINT "pos_menu_categories_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_menu_categories" ADD CONSTRAINT "pos_menu_categories_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_menu_categories" ADD CONSTRAINT "pos_menu_categories_product_category_id_fkey" FOREIGN KEY ("product_category_id") REFERENCES "product_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_menu_items" ADD CONSTRAINT "pos_menu_items_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_menu_items" ADD CONSTRAINT "pos_menu_items_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_menu_items" ADD CONSTRAINT "pos_menu_items_menu_category_id_fkey" FOREIGN KEY ("menu_category_id") REFERENCES "pos_menu_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_menu_items" ADD CONSTRAINT "pos_menu_items_product_category_id_fkey" FOREIGN KEY ("product_category_id") REFERENCES "product_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_menu_item_prices" ADD CONSTRAINT "pos_menu_item_prices_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_menu_item_prices" ADD CONSTRAINT "pos_menu_item_prices_account_id_item_id_fkey" FOREIGN KEY ("account_id", "item_id") REFERENCES "pos_menu_items"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_menu_item_prices" ADD CONSTRAINT "pos_menu_item_prices_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_payment_methods" ADD CONSTRAINT "pos_payment_methods_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_payment_methods" ADD CONSTRAINT "pos_payment_methods_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_payment_methods" ADD CONSTRAINT "pos_payment_methods_closing_line_id_fkey" FOREIGN KEY ("closing_line_id") REFERENCES "closing_payment_lines"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_tickets" ADD CONSTRAINT "pos_tickets_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_tickets" ADD CONSTRAINT "pos_tickets_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_tickets" ADD CONSTRAINT "pos_tickets_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_tickets" ADD CONSTRAINT "pos_tickets_terminal_id_fkey" FOREIGN KEY ("terminal_id") REFERENCES "pos_terminals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_ticket_lines" ADD CONSTRAINT "pos_ticket_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_ticket_lines" ADD CONSTRAINT "pos_ticket_lines_account_id_ticket_id_fkey" FOREIGN KEY ("account_id", "ticket_id") REFERENCES "pos_tickets"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_ticket_payments" ADD CONSTRAINT "pos_ticket_payments_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_ticket_payments" ADD CONSTRAINT "pos_ticket_payments_account_id_ticket_id_fkey" FOREIGN KEY ("account_id", "ticket_id") REFERENCES "pos_tickets"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_ticket_events" ADD CONSTRAINT "pos_ticket_events_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_ticket_events" ADD CONSTRAINT "pos_ticket_events_account_id_ticket_id_fkey" FOREIGN KEY ("account_id", "ticket_id") REFERENCES "pos_tickets"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Barkod, kısa kod ve ödeme yöntemi adı işletmede (arşivlenmemişler arasında) tekildir.
CREATE UNIQUE INDEX "pos_menu_items_business_barcode_active" ON "pos_menu_items"("business_id", "barcode") WHERE "archived_at" IS NULL AND "barcode" IS NOT NULL;
CREATE UNIQUE INDEX "pos_menu_items_business_code_active" ON "pos_menu_items"("business_id", lower("code")) WHERE "archived_at" IS NULL AND "code" IS NOT NULL;
CREATE UNIQUE INDEX "pos_payment_methods_business_name_active" ON "pos_payment_methods"("business_id", lower("name")) WHERE "archived_at" IS NULL;

-- Hesap ayrımı (bkz. ilk migration).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pos_terminals', 'pos_staff_pins', 'pos_menu_categories', 'pos_menu_items', 'pos_menu_item_prices',
                           'pos_payment_methods', 'pos_tickets', 'pos_ticket_lines', 'pos_ticket_payments', 'pos_ticket_events']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id())', t);
  END LOOP;
END $$;

-- Satış terminali oturumsuz çalışır (kiosk gibi): eşleme kodunun ya da cihaz
-- anahtarının özetinden hesabı ve şubeyi yalnızca bu iki dar fonksiyon söyler.
CREATE FUNCTION pos_terminal_pairing_resolve(hash text)
  RETURNS TABLE (terminal_id uuid, account_id uuid, branch_id uuid, expires_at timestamp)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT t."id", t."account_id", t."branch_id", t."pairing_expires_at"
    FROM "pos_terminals" t
    WHERE t."pairing_code_hash" = hash AND t."revoked_at" IS NULL
  $$;
REVOKE ALL ON FUNCTION pos_terminal_pairing_resolve(text) FROM PUBLIC;

CREATE FUNCTION pos_terminal_resolve(hash text)
  RETURNS TABLE (terminal_id uuid, account_id uuid, branch_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT t."id", t."account_id", t."branch_id"
    FROM "pos_terminals" t
    WHERE t."token_hash" = hash AND t."revoked_at" IS NULL
  $$;
REVOKE ALL ON FUNCTION pos_terminal_resolve(text) FROM PUBLIC;

-- Hazır rollerin yeni yetkileri (mevcut hesaplara da eklenir).
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, p.scope::"PermissionScope"
FROM "roles" r
JOIN (VALUES
  ('OWNER', 'POS_SELL', 'ACCOUNT'),
  ('OWNER', 'POS_MANAGE', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'POS_SELL', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'POS_MANAGE', 'BUSINESS'),
  ('BRANCH_MANAGER', 'POS_SELL', 'BRANCH'),
  ('BRANCH_MANAGER', 'POS_MANAGE', 'BRANCH'),
  ('SHIFT_LEAD', 'POS_SELL', 'BRANCH'),
  ('STAFF', 'POS_SELL', 'BRANCH')
) AS p(template, permission, scope)
  ON (p.template = 'OWNER' AND r."is_owner") OR (p.template <> 'OWNER' AND r."template_key" = p.template)
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
