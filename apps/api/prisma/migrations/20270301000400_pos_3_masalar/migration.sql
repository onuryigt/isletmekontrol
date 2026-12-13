-- POS-3: salon bölümleri, masalar, terminal profilleri ve işletme ayarları,
-- tükendi işaretleri; adisyona masa, kişi, garson, düzenleme kirası (docs/pos-3.md).

ALTER TABLE "pos_terminals" ADD COLUMN     "bridge_terminal_id" UUID,
ADD COLUMN     "profile_id" UUID,
ADD COLUMN     "settings" JSONB;

ALTER TABLE "pos_tickets" ADD COLUMN     "bill_requested_at" TIMESTAMP(3),
ADD COLUMN     "customer_name" TEXT,
ADD COLUMN     "guest_count" INTEGER,
ADD COLUMN     "last_order_at" TIMESTAMP(3),
ADD COLUMN     "lock_expires_at" TIMESTAMP(3),
ADD COLUMN     "lock_membership_id" UUID,
ADD COLUMN     "lock_name" TEXT,
ADD COLUMN     "lock_since" TIMESTAMP(3),
ADD COLUMN     "lock_terminal_id" UUID,
ADD COLUMN     "lock_terminal_name" TEXT,
ADD COLUMN     "paying_at" TIMESTAMP(3),
ADD COLUMN     "table_id" UUID,
ADD COLUMN     "waiter_membership_id" UUID,
ADD COLUMN     "waiter_name" TEXT;

CREATE TABLE "pos_areas" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "grid_cols" INTEGER NOT NULL DEFAULT 10,
    "grid_rows" INTEGER NOT NULL DEFAULT 5,
    "show_plan" BOOLEAN NOT NULL DEFAULT true,
    "color_rules" JSONB,
    "fixtures" JSONB,
    "layout_version" INTEGER NOT NULL DEFAULT 1,
    "archived_at" TIMESTAMP(3),
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_areas_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pos_tables" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "area_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "shape" TEXT NOT NULL DEFAULT 'RECT',
    "x" INTEGER NOT NULL DEFAULT 0,
    "y" INTEGER NOT NULL DEFAULT 0,
    "w" INTEGER NOT NULL DEFAULT 1,
    "h" INTEGER NOT NULL DEFAULT 1,
    "rotation" INTEGER NOT NULL DEFAULT 0,
    "seats" INTEGER NOT NULL DEFAULT 4,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "dirty_at" TIMESTAMP(3),
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_tables_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pos_settings" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "settings" JSONB NOT NULL,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_settings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pos_terminal_profiles" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'CASHIER',
    "settings" JSONB,
    "archived_at" TIMESTAMP(3),
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_terminal_profiles_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pos_stock_outs" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "menu_item_id" UUID,
    "option_id" UUID,
    "name" TEXT NOT NULL,
    "remaining" INTEGER,
    "set_by_membership_id" UUID,
    "set_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_stock_outs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "pos_areas_account_id_idx" ON "pos_areas"("account_id");

CREATE INDEX "pos_areas_branch_id_idx" ON "pos_areas"("branch_id");

CREATE UNIQUE INDEX "pos_areas_account_id_id_key" ON "pos_areas"("account_id", "id");

CREATE INDEX "pos_tables_account_id_idx" ON "pos_tables"("account_id");

CREATE INDEX "pos_tables_area_id_idx" ON "pos_tables"("area_id");

CREATE INDEX "pos_tables_branch_id_idx" ON "pos_tables"("branch_id");

CREATE UNIQUE INDEX "pos_tables_account_id_id_key" ON "pos_tables"("account_id", "id");

CREATE UNIQUE INDEX "pos_settings_business_id_key" ON "pos_settings"("business_id");

CREATE INDEX "pos_settings_account_id_idx" ON "pos_settings"("account_id");

CREATE UNIQUE INDEX "pos_settings_account_id_business_id_key" ON "pos_settings"("account_id", "business_id");

CREATE INDEX "pos_terminal_profiles_account_id_idx" ON "pos_terminal_profiles"("account_id");

CREATE INDEX "pos_terminal_profiles_business_id_idx" ON "pos_terminal_profiles"("business_id");

CREATE UNIQUE INDEX "pos_terminal_profiles_account_id_id_key" ON "pos_terminal_profiles"("account_id", "id");

CREATE INDEX "pos_stock_outs_account_id_idx" ON "pos_stock_outs"("account_id");

CREATE UNIQUE INDEX "pos_stock_outs_branch_id_menu_item_id_key" ON "pos_stock_outs"("branch_id", "menu_item_id");

CREATE UNIQUE INDEX "pos_stock_outs_branch_id_option_id_key" ON "pos_stock_outs"("branch_id", "option_id");

CREATE INDEX "pos_tickets_table_id_status_idx" ON "pos_tickets"("table_id", "status");

ALTER TABLE "pos_terminals" ADD CONSTRAINT "pos_terminals_profile_id_fkey" FOREIGN KEY ("profile_id") REFERENCES "pos_terminal_profiles"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "pos_terminals" ADD CONSTRAINT "pos_terminals_bridge_terminal_id_fkey" FOREIGN KEY ("bridge_terminal_id") REFERENCES "pos_terminals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "pos_tickets" ADD CONSTRAINT "pos_tickets_table_id_fkey" FOREIGN KEY ("table_id") REFERENCES "pos_tables"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "pos_areas" ADD CONSTRAINT "pos_areas_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_areas" ADD CONSTRAINT "pos_areas_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_tables" ADD CONSTRAINT "pos_tables_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_tables" ADD CONSTRAINT "pos_tables_account_id_area_id_fkey" FOREIGN KEY ("account_id", "area_id") REFERENCES "pos_areas"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_settings" ADD CONSTRAINT "pos_settings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_settings" ADD CONSTRAINT "pos_settings_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_terminal_profiles" ADD CONSTRAINT "pos_terminal_profiles_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_terminal_profiles" ADD CONSTRAINT "pos_terminal_profiles_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_stock_outs" ADD CONSTRAINT "pos_stock_outs_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "pos_stock_outs" ADD CONSTRAINT "pos_stock_outs_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Masa adı şubede, bölüm adı şubede (arşivlenmemişler arasında) tekildir.
CREATE UNIQUE INDEX "pos_tables_branch_name_active" ON "pos_tables"("branch_id", lower("name")) WHERE "archived_at" IS NULL;
CREATE UNIQUE INDEX "pos_areas_branch_name_active" ON "pos_areas"("branch_id", lower("name")) WHERE "archived_at" IS NULL;
CREATE UNIQUE INDEX "pos_terminal_profiles_business_name_active" ON "pos_terminal_profiles"("business_id", lower("name")) WHERE "archived_at" IS NULL;

-- Hesap ayrımı (bkz. ilk migration).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pos_areas', 'pos_tables', 'pos_settings', 'pos_terminal_profiles', 'pos_stock_outs']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id())', t);
  END LOOP;
END $$;

-- Hazır rollerin yeni yetkileri (mevcut hesaplara da eklenir).
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, p.scope::"PermissionScope"
FROM "roles" r
JOIN (VALUES
  ('OWNER', 'POS_TABLE_TAKEOVER', 'ACCOUNT'),
  ('OWNER', 'POS_STOCK_OUT', 'ACCOUNT'),
  ('OWNER', 'POS_ASSIGN_WAITER', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'POS_TABLE_TAKEOVER', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'POS_STOCK_OUT', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'POS_ASSIGN_WAITER', 'BUSINESS'),
  ('BRANCH_MANAGER', 'POS_TABLE_TAKEOVER', 'BRANCH'),
  ('BRANCH_MANAGER', 'POS_STOCK_OUT', 'BRANCH'),
  ('BRANCH_MANAGER', 'POS_ASSIGN_WAITER', 'BRANCH'),
  ('SHIFT_LEAD', 'POS_TABLE_TAKEOVER', 'BRANCH'),
  ('SHIFT_LEAD', 'POS_STOCK_OUT', 'BRANCH'),
  ('SHIFT_LEAD', 'POS_ASSIGN_WAITER', 'BRANCH')
) AS p(template, permission, scope)
  ON (p.template = 'OWNER' AND r."is_owner") OR (p.template <> 'OWNER' AND r."template_key" = p.template)
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
