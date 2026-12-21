-- Kardo üstünlük turu, ikinci tur (kapanış): ay sonu maliyet kapanışı ve dönem kilidi,
-- muhasebe hesap planı eşlemesi, demirbaş kartı ve zimmet.

-- Ay sonu maliyet kapanışı. Her kapanış ayrı satırdır; geri açılan kapanış silinmez,
-- durumu REOPENED olur ve yeniden kapanınca yeni satır açılır (geçmiş korunur).
CREATE TABLE "accounting_periods" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "period" TEXT NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'CLOSED',
    "opening_value" INTEGER NOT NULL DEFAULT 0,
    "purchases_value" INTEGER NOT NULL DEFAULT 0,
    "cogs_value" INTEGER NOT NULL DEFAULT 0,
    "waste_value" INTEGER NOT NULL DEFAULT 0,
    "count_diff_value" INTEGER NOT NULL DEFAULT 0,
    "adjustment_value" INTEGER NOT NULL DEFAULT 0,
    "other_value" INTEGER NOT NULL DEFAULT 0,
    "closing_value" INTEGER NOT NULL DEFAULT 0,
    "snapshot" JSONB NOT NULL DEFAULT '{}',
    "note" TEXT,
    "closed_by_id" UUID,
    "closed_by_name" TEXT NOT NULL,
    "closed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reopened_by_id" UUID,
    "reopened_by_name" TEXT,
    "reopened_at" TIMESTAMP(3),
    "reopen_reason" TEXT,
    CONSTRAINT "accounting_periods_pkey" PRIMARY KEY ("id")
);

-- Muhasebe hesap planı eşlemesi: kaynak (sistem kalemi, etiket, gider kategorisi,
-- ödeme yöntemi, KDV oranı) → hesap kodu.
CREATE TABLE "accounting_account_maps" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "source_type" TEXT NOT NULL,
    "source_key" TEXT NOT NULL,
    "account_code" TEXT NOT NULL,
    "account_name" TEXT,
    "updated_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "accounting_account_maps_pkey" PRIMARY KEY ("id")
);

-- Demirbaş kartı.
CREATE TABLE "fixed_assets" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "serial_no" TEXT,
    "acquisition_date" DATE NOT NULL,
    "cost" INTEGER NOT NULL,
    "salvage_value" INTEGER NOT NULL DEFAULT 0,
    "useful_life_years" INTEGER NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'STRAIGHT_LINE',
    "account_code" TEXT,
    "source_invoice_id" UUID,
    "source_invoice_line_id" UUID,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "disposed_at" DATE,
    "disposal_amount" INTEGER,
    "disposal_note" TEXT,
    "note" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "fixed_assets_pkey" PRIMARY KEY ("id")
);

-- Zimmet geçmişi: demirbaş kimde, ne zamandan beri.
CREATE TABLE "fixed_asset_assignments" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "asset_id" UUID NOT NULL,
    "membership_id" UUID,
    "assignee_name" TEXT NOT NULL,
    "assigned_at" DATE NOT NULL,
    "returned_at" DATE,
    "note" TEXT,
    "assigned_by_name" TEXT NOT NULL,
    "returned_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "fixed_asset_assignments_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "accounting_periods_account_id_id_key" ON "accounting_periods"("account_id", "id");
CREATE INDEX "accounting_periods_account_id_idx" ON "accounting_periods"("account_id");
CREATE INDEX "accounting_periods_business_id_status_period_end_idx" ON "accounting_periods"("business_id", "status", "period_end");
-- Bir işletmenin aynı ayı için aynı anda tek geçerli kapanış.
CREATE UNIQUE INDEX "accounting_periods_closed_key" ON "accounting_periods"("business_id", "period") WHERE "status" = 'CLOSED';

CREATE UNIQUE INDEX "accounting_account_maps_account_id_id_key" ON "accounting_account_maps"("account_id", "id");
CREATE UNIQUE INDEX "accounting_account_maps_business_id_source_type_source_key_key" ON "accounting_account_maps"("business_id", "source_type", "source_key");
CREATE INDEX "accounting_account_maps_account_id_idx" ON "accounting_account_maps"("account_id");

CREATE UNIQUE INDEX "fixed_assets_account_id_id_key" ON "fixed_assets"("account_id", "id");
CREATE UNIQUE INDEX "fixed_assets_business_id_code_key" ON "fixed_assets"("business_id", "code");
CREATE UNIQUE INDEX "fixed_assets_source_invoice_line_id_key" ON "fixed_assets"("source_invoice_line_id");
CREATE INDEX "fixed_assets_account_id_idx" ON "fixed_assets"("account_id");
CREATE INDEX "fixed_assets_business_id_status_idx" ON "fixed_assets"("business_id", "status");

CREATE UNIQUE INDEX "fixed_asset_assignments_account_id_id_key" ON "fixed_asset_assignments"("account_id", "id");
CREATE INDEX "fixed_asset_assignments_account_id_idx" ON "fixed_asset_assignments"("account_id");
CREATE INDEX "fixed_asset_assignments_asset_id_assigned_at_idx" ON "fixed_asset_assignments"("asset_id", "assigned_at");
-- Bir demirbaş aynı anda tek kişide.
CREATE UNIQUE INDEX "fixed_asset_assignments_open_key" ON "fixed_asset_assignments"("asset_id") WHERE "returned_at" IS NULL;

ALTER TABLE "accounting_periods" ADD CONSTRAINT "accounting_periods_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "accounting_account_maps" ADD CONSTRAINT "accounting_account_maps_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "fixed_asset_assignments" ADD CONSTRAINT "fixed_asset_assignments_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "fixed_asset_assignments" ADD CONSTRAINT "fixed_asset_assignments_account_id_asset_id_fkey" FOREIGN KEY ("account_id", "asset_id") REFERENCES "fixed_assets"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Değer kuralları.
ALTER TABLE "accounting_periods" ADD CONSTRAINT "accounting_periods_values_check"
  CHECK ("period" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'
    AND "period_end" >= "period_start"
    AND "status" IN ('CLOSED', 'REOPENED')
    AND ("status" = 'CLOSED' OR ("reopened_at" IS NOT NULL AND "reopen_reason" IS NOT NULL)));
ALTER TABLE "accounting_account_maps" ADD CONSTRAINT "accounting_account_maps_values_check"
  CHECK ("source_type" IN ('SYSTEM', 'TAG', 'EXPENSE_CATEGORY', 'PAYMENT_METHOD', 'VAT_IN', 'VAT_OUT')
    AND length(btrim("account_code")) BETWEEN 1 AND 40);
ALTER TABLE "fixed_assets" ADD CONSTRAINT "fixed_assets_values_check"
  CHECK ("cost" > 0 AND "salvage_value" >= 0 AND "salvage_value" < "cost"
    AND "useful_life_years" BETWEEN 1 AND 50
    AND "method" IN ('STRAIGHT_LINE', 'DECLINING_BALANCE')
    AND "status" IN ('ACTIVE', 'DISPOSED')
    AND ("status" = 'ACTIVE' OR "disposed_at" IS NOT NULL)
    AND length(btrim("name")) BETWEEN 1 AND 120);
ALTER TABLE "fixed_asset_assignments" ADD CONSTRAINT "fixed_asset_assignments_values_check"
  CHECK (length(btrim("assignee_name")) BETWEEN 1 AND 120 AND ("returned_at" IS NULL OR "returned_at" >= "assigned_at"));

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "accounting_periods" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "accounting_periods" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "accounting_periods"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "accounting_account_maps" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "accounting_account_maps" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "accounting_account_maps"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "fixed_assets" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "fixed_assets" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "fixed_assets"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "fixed_asset_assignments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "fixed_asset_assignments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "fixed_asset_assignments"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
