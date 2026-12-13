-- POS-4: adisyon işlemleri ve yerinde onay (docs/pos-4.md): masa taşıma ve
-- birleştirme, kalem taşıma, ikram, iptal ve zayi, adisyon iptali, indirim,
-- servis ücreti, fiyat değiştirme; sebep listesi, indirim türleri, işlem
-- kuralları, rol limitleri, onay kuralları ve onay kayıtları.

ALTER TYPE "PosTicketStatus" ADD VALUE 'MERGED';

ALTER TABLE "pos_menu_items" ADD COLUMN "open_price" BOOLEAN NOT NULL DEFAULT false;

ALTER TABLE "pos_ticket_events" ADD COLUMN     "amount" INTEGER,
ADD COLUMN     "approval_id" UUID;

ALTER TABLE "pos_ticket_lines" ADD COLUMN     "discount_by_name" TEXT,
ADD COLUMN     "discount_id" UUID,
ADD COLUMN     "discount_name" TEXT,
ADD COLUMN     "discount_reason" TEXT,
ADD COLUMN     "discount_type" TEXT,
ADD COLUMN     "discount_value" INTEGER,
ADD COLUMN     "list_unit_price" INTEGER,
ADD COLUMN     "price_reason" TEXT,
ADD COLUMN     "remove_kind" TEXT,
ADD COLUMN     "remove_note" TEXT,
ADD COLUMN     "remove_reason" TEXT,
ADD COLUMN     "removed_by_membership_id" UUID,
ADD COLUMN     "sent_at" TIMESTAMP(3),
ADD COLUMN     "treat" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "treat_note" TEXT,
ADD COLUMN     "treat_reason" TEXT,
ADD COLUMN     "treated_by_name" TEXT;

ALTER TABLE "pos_tickets" ADD COLUMN     "ticket_note" TEXT,
ADD COLUMN     "cancel_note" TEXT,
ADD COLUMN     "cancel_reason" TEXT,
ADD COLUMN     "cancelled_by_name" TEXT,
ADD COLUMN     "discount_by_name" TEXT,
ADD COLUMN     "discount_id" UUID,
ADD COLUMN     "discount_name" TEXT,
ADD COLUMN     "discount_reason" TEXT,
ADD COLUMN     "discount_total" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "discount_type" TEXT,
ADD COLUMN     "discount_value" INTEGER,
ADD COLUMN     "merged_into_id" UUID,
ADD COLUMN     "service_charge_removed" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "service_charge_total" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "service_charge_type" TEXT,
ADD COLUMN     "service_charge_value" INTEGER,
ADD COLUMN     "subtotal" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "treat_total" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "pos_reasons" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "needs_note" BOOLEAN NOT NULL DEFAULT false,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_reasons_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pos_discounts" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "value" INTEGER NOT NULL,
    "scope" TEXT NOT NULL DEFAULT 'ANY',
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_discounts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pos_ops_policies" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "service_charge_type" TEXT NOT NULL DEFAULT 'NONE',
    "service_charge_value" INTEGER NOT NULL DEFAULT 0,
    "service_charge_auto" BOOLEAN NOT NULL DEFAULT false,
    "service_charge_order_types" TEXT[] DEFAULT ARRAY['DINE_IN']::TEXT[],
    "allowed_discount_rates" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "only_defined_discounts" BOOLEAN NOT NULL DEFAULT false,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_ops_policies_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pos_role_limits" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "role_id" UUID NOT NULL,
    "max_discount_percent" INTEGER,
    "max_discount_amount" INTEGER,
    "max_treat_daily" INTEGER,
    "max_void_count_daily" INTEGER,
    "max_void_amount_daily" INTEGER,
    "max_price_drop_percent" INTEGER,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_role_limits_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pos_approval_rules" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "action" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "threshold" INTEGER NOT NULL DEFAULT 0,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_approval_rules_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pos_approvals" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "ticket_id" UUID,
    "ticket_number" INTEGER,
    "action" TEXT NOT NULL,
    "amount" INTEGER NOT NULL DEFAULT 0,
    "reasons" TEXT[],
    "method" TEXT NOT NULL DEFAULT 'PIN',
    "status" TEXT NOT NULL,
    "requested_by_membership_id" UUID,
    "requested_by_name" TEXT NOT NULL,
    "approver_membership_id" UUID,
    "approver_name" TEXT,
    "terminal_id" UUID,
    "terminal_name" TEXT,
    "summary" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_approvals_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "pos_reasons_account_id_idx" ON "pos_reasons"("account_id");

CREATE INDEX "pos_reasons_business_id_kind_idx" ON "pos_reasons"("business_id", "kind");

CREATE INDEX "pos_discounts_account_id_idx" ON "pos_discounts"("account_id");

CREATE INDEX "pos_discounts_business_id_idx" ON "pos_discounts"("business_id");

CREATE UNIQUE INDEX "pos_ops_policies_business_id_key" ON "pos_ops_policies"("business_id");

CREATE INDEX "pos_ops_policies_account_id_idx" ON "pos_ops_policies"("account_id");

CREATE UNIQUE INDEX "pos_ops_policies_account_id_business_id_key" ON "pos_ops_policies"("account_id", "business_id");

CREATE INDEX "pos_role_limits_account_id_idx" ON "pos_role_limits"("account_id");

CREATE UNIQUE INDEX "pos_role_limits_business_id_role_id_key" ON "pos_role_limits"("business_id", "role_id");

CREATE INDEX "pos_approval_rules_account_id_idx" ON "pos_approval_rules"("account_id");

CREATE UNIQUE INDEX "pos_approval_rules_business_id_action_key" ON "pos_approval_rules"("business_id", "action");

CREATE INDEX "pos_approvals_account_id_idx" ON "pos_approvals"("account_id");

CREATE INDEX "pos_approvals_branch_id_created_at_idx" ON "pos_approvals"("branch_id", "created_at");

CREATE INDEX "pos_ticket_events_membership_id_type_created_at_idx" ON "pos_ticket_events"("membership_id", "type", "created_at");

ALTER TABLE "pos_reasons" ADD CONSTRAINT "pos_reasons_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_reasons" ADD CONSTRAINT "pos_reasons_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_discounts" ADD CONSTRAINT "pos_discounts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_discounts" ADD CONSTRAINT "pos_discounts_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_ops_policies" ADD CONSTRAINT "pos_ops_policies_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_ops_policies" ADD CONSTRAINT "pos_ops_policies_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_role_limits" ADD CONSTRAINT "pos_role_limits_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_role_limits" ADD CONSTRAINT "pos_role_limits_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_role_limits" ADD CONSTRAINT "pos_role_limits_account_id_role_id_fkey" FOREIGN KEY ("account_id", "role_id") REFERENCES "roles"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_approval_rules" ADD CONSTRAINT "pos_approval_rules_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_approval_rules" ADD CONSTRAINT "pos_approval_rules_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_approvals" ADD CONSTRAINT "pos_approvals_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Kalem kaydı: göçten önce açılmış adisyonların kalemleri kayda geçmiş sayılır.
UPDATE "pos_ticket_lines" SET "sent_at" = "created_at" WHERE "sent_at" IS NULL;
-- Var olan adisyonların ara toplamı: göçten önce indirim yoktu.
UPDATE "pos_tickets" SET "subtotal" = "total";

-- Hesap ayrımı (bkz. ilk migration).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pos_reasons', 'pos_discounts', 'pos_ops_policies', 'pos_role_limits', 'pos_approval_rules', 'pos_approvals']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id())', t);
  END LOOP;
END $$;

-- Değiştirilemez olay günlüğü: adisyon olayı ve onay kaydı yazıldıktan sonra
-- güncellenemez (hesap silinirken satırların silinmesi serbesttir).
CREATE OR REPLACE FUNCTION pos_immutable_row() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'POS olay günlüğü değiştirilemez (%).', TG_TABLE_NAME USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER pos_ticket_events_immutable BEFORE UPDATE ON "pos_ticket_events" FOR EACH ROW EXECUTE FUNCTION pos_immutable_row();
CREATE TRIGGER pos_approvals_immutable BEFORE UPDATE ON "pos_approvals" FOR EACH ROW EXECUTE FUNCTION pos_immutable_row();

-- Hazır rollerin yeni yetkileri (mevcut hesaplara da eklenir).
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, p.scope::"PermissionScope"
FROM "roles" r
JOIN (VALUES
  ('OWNER', 'POS_MOVE_TABLE', 'ACCOUNT'), ('OWNER', 'POS_MERGE_TABLE', 'ACCOUNT'), ('OWNER', 'POS_MOVE_LINES', 'ACCOUNT'),
  ('OWNER', 'POS_TREAT', 'ACCOUNT'), ('OWNER', 'POS_VOID', 'ACCOUNT'), ('OWNER', 'POS_WASTE', 'ACCOUNT'),
  ('OWNER', 'POS_DISCOUNT', 'ACCOUNT'), ('OWNER', 'POS_PRICE_OVERRIDE', 'ACCOUNT'), ('OWNER', 'POS_APPROVE', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'POS_MOVE_TABLE', 'BUSINESS'), ('BUSINESS_MANAGER', 'POS_MERGE_TABLE', 'BUSINESS'), ('BUSINESS_MANAGER', 'POS_MOVE_LINES', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'POS_TREAT', 'BUSINESS'), ('BUSINESS_MANAGER', 'POS_VOID', 'BUSINESS'), ('BUSINESS_MANAGER', 'POS_WASTE', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'POS_DISCOUNT', 'BUSINESS'), ('BUSINESS_MANAGER', 'POS_PRICE_OVERRIDE', 'BUSINESS'), ('BUSINESS_MANAGER', 'POS_APPROVE', 'BUSINESS'),
  ('BRANCH_MANAGER', 'POS_MOVE_TABLE', 'BRANCH'), ('BRANCH_MANAGER', 'POS_MERGE_TABLE', 'BRANCH'), ('BRANCH_MANAGER', 'POS_MOVE_LINES', 'BRANCH'),
  ('BRANCH_MANAGER', 'POS_TREAT', 'BRANCH'), ('BRANCH_MANAGER', 'POS_VOID', 'BRANCH'), ('BRANCH_MANAGER', 'POS_WASTE', 'BRANCH'),
  ('BRANCH_MANAGER', 'POS_DISCOUNT', 'BRANCH'), ('BRANCH_MANAGER', 'POS_PRICE_OVERRIDE', 'BRANCH'), ('BRANCH_MANAGER', 'POS_APPROVE', 'BRANCH'),
  ('SHIFT_LEAD', 'POS_MOVE_TABLE', 'BRANCH'), ('SHIFT_LEAD', 'POS_MERGE_TABLE', 'BRANCH'), ('SHIFT_LEAD', 'POS_MOVE_LINES', 'BRANCH')
) AS p(template, permission, scope)
  ON (p.template = 'OWNER' AND r."is_owner") OR (p.template <> 'OWNER' AND r."template_key" = p.template)
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
