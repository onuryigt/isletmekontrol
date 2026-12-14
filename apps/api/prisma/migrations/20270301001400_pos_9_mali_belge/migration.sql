ALTER TABLE "pos_menu_items" ADD COLUMN     "fiscal_tax_group_id" UUID;

CREATE TABLE "pos_fiscal_devices" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "terminal_id" UUID,
    "name" TEXT NOT NULL,
    "brand" TEXT NOT NULL,
    "device_model" TEXT NOT NULL,
    "serial" TEXT NOT NULL,
    "registration" TEXT NOT NULL,
    "connection" TEXT NOT NULL,
    "host" TEXT,
    "port" INTEGER,
    "protocol" TEXT NOT NULL,
    "pin_sealed" TEXT,
    "mode" TEXT NOT NULL DEFAULT 'OK',
    "version" TEXT,
    "last_seen_at" TIMESTAMP(3),
    "last_action_at" TIMESTAMP(3),
    "last_receipt" TEXT,
    "last_z" TEXT,
    "error" TEXT,

    CONSTRAINT "pos_fiscal_devices_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pos_fiscal_configs" (
    "branch_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "integration" TEXT NOT NULL DEFAULT 'NONE',
    "fiscal_on_send" TEXT NOT NULL DEFAULT 'skip',
    "profiles" JSONB NOT NULL DEFAULT '{}',
    "tsm_code" TEXT,
    "last_sync_at" TIMESTAMP(3),
    "threshold" INTEGER NOT NULL DEFAULT 3,
    "accounting" TEXT NOT NULL DEFAULT 'NONE',
    "mappings" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "pos_fiscal_configs_pkey" PRIMARY KEY ("branch_id")
);

CREATE TABLE "pos_tax_groups" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "rate_bp" INTEGER NOT NULL,
    "fiscal_department" INTEGER,
    "history" JSONB NOT NULL DEFAULT '[]',

    CONSTRAINT "pos_tax_groups_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pos_tax_offices" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "city" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" INTEGER NOT NULL,

    CONSTRAINT "pos_tax_offices_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "pos_fiscal_tickets" (
    "ticket_id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "device_id" UUID,
    "owner" TEXT,
    "state" TEXT NOT NULL DEFAULT 'READY',
    "number" TEXT,
    "single" BOOLEAN,
    "copy" BOOLEAN NOT NULL DEFAULT false,
    "decision" TEXT,
    "exceptions" JSONB NOT NULL DEFAULT '{}',
    "reason" TEXT,
    "actor_id" UUID,
    "version" INTEGER,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_fiscal_tickets_pkey" PRIMARY KEY ("ticket_id")
);

CREATE TABLE "pos_fiscal_documents" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "ticket_id" UUID,
    "device_id" UUID,
    "key" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "number" TEXT,
    "ettn" TEXT,
    "amount" INTEGER NOT NULL,
    "payload" JSONB NOT NULL,
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_fiscal_documents_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "pos_fiscal_devices_account_id_id_key" ON "pos_fiscal_devices"("account_id", "id");

CREATE UNIQUE INDEX "pos_fiscal_devices_account_id_serial_key" ON "pos_fiscal_devices"("account_id", "serial");

CREATE UNIQUE INDEX "pos_fiscal_devices_branch_id_terminal_id_key" ON "pos_fiscal_devices"("branch_id", "terminal_id");

CREATE INDEX "pos_fiscal_configs_account_id_idx" ON "pos_fiscal_configs"("account_id");

CREATE UNIQUE INDEX "pos_tax_groups_account_id_id_key" ON "pos_tax_groups"("account_id", "id");

CREATE UNIQUE INDEX "pos_tax_groups_business_id_fiscal_department_key" ON "pos_tax_groups"("business_id", "fiscal_department");

CREATE UNIQUE INDEX "pos_tax_offices_account_id_city_name_version_key" ON "pos_tax_offices"("account_id", "city", "name", "version");

CREATE INDEX "pos_fiscal_tickets_account_id_branch_id_state_idx" ON "pos_fiscal_tickets"("account_id", "branch_id", "state");

CREATE INDEX "pos_fiscal_documents_account_id_branch_id_status_idx" ON "pos_fiscal_documents"("account_id", "branch_id", "status");

CREATE INDEX "pos_fiscal_documents_ticket_id_idx" ON "pos_fiscal_documents"("ticket_id");

CREATE UNIQUE INDEX "pos_fiscal_documents_account_id_key_key" ON "pos_fiscal_documents"("account_id", "key");

CREATE UNIQUE INDEX pos_fiscal_default ON pos_fiscal_devices(branch_id) WHERE terminal_id IS NULL;
ALTER TABLE pos_fiscal_devices ADD FOREIGN KEY (account_id, terminal_id) REFERENCES pos_terminals(account_id,id) ON DELETE CASCADE;
ALTER TABLE pos_tax_groups ADD FOREIGN KEY (account_id, business_id) REFERENCES businesses(account_id,id) ON DELETE CASCADE;
ALTER TABLE pos_tax_offices ADD FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE;
ALTER TABLE pos_menu_items ADD FOREIGN KEY (account_id, fiscal_tax_group_id) REFERENCES pos_tax_groups(account_id,id);
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pos_fiscal_devices','pos_fiscal_configs','pos_fiscal_tickets','pos_fiscal_documents','pos_tax_groups','pos_tax_offices'] LOOP
    IF t LIKE 'pos_fiscal_%' THEN
      EXECUTE format('ALTER TABLE %I ADD FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id,id) ON DELETE CASCADE', t);
    END IF;
    IF t IN ('pos_fiscal_tickets','pos_fiscal_documents') THEN
      EXECUTE format('ALTER TABLE %I ADD FOREIGN KEY (account_id,ticket_id) REFERENCES pos_tickets(account_id,id) ON DELETE CASCADE', t);
    END IF;
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id())', t);
  END LOOP;
END $$;

-- Ürün kartı başka ekrandan güncellense de gruptan kopmasın.
CREATE FUNCTION pos_product_tax_rate() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.fiscal_tax_group_id IS NOT NULL THEN
    SELECT rate_bp INTO STRICT NEW.tax_rate_bp FROM pos_tax_groups
      WHERE account_id = NEW.account_id AND business_id = NEW.business_id AND id = NEW.fiscal_tax_group_id FOR SHARE;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER pos_product_tax_rate BEFORE INSERT OR UPDATE OF fiscal_tax_group_id, tax_rate_bp ON pos_menu_items
FOR EACH ROW EXECUTE FUNCTION pos_product_tax_rate();

-- Zamanlayıcı yalnız aktarım açılmış hesapları alır.
CREATE FUNCTION pos_fiscal_due_accounts() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public, pg_temp AS $$
  SELECT DISTINCT account_id FROM pos_fiscal_configs WHERE accounting <> 'NONE'
$$;
REVOKE ALL ON FUNCTION pos_fiscal_due_accounts() FROM PUBLIC;
