-- Parçalama: bir üründen birçok ürün çıkar (karkas, bütün et, bütün balık). Yalnız yeni tablolar; eski sürüm okumaz.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir. Satış bu sırada durmaz.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, branches IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Gereken tablolar kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE "stock_cuttings" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "no" INTEGER NOT NULL,
    "source_warehouse_id" UUID NOT NULL,
    "output_warehouse_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit_id" UUID NOT NULL,
    "base_quantity" DECIMAL(18,4) NOT NULL,
    "base_unit_id" UUID NOT NULL,
    "waste_quantity" DECIMAL(18,4),
    "total_cost" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "cost_incomplete" BOOLEAN NOT NULL DEFAULT false,
    "business_date" DATE NOT NULL,
    "note" TEXT,
    "status" TEXT NOT NULL DEFAULT 'DONE',
    "reversed_at" TIMESTAMP(3),
    "reversed_by_name" TEXT,
    "reverse_reason" TEXT,
    "request_id" UUID,
    "request_content" JSONB,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "stock_cuttings_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_cuttings_status_check" CHECK ("status" IN ('DONE', 'REVERSED')),
    CONSTRAINT "stock_cuttings_quantity_check" CHECK ("base_quantity" > 0 AND ("waste_quantity" IS NULL OR "waste_quantity" >= 0))
);
CREATE UNIQUE INDEX "stock_cuttings_account_id_id_key" ON "stock_cuttings"("account_id", "id");
CREATE UNIQUE INDEX "stock_cuttings_business_id_no_key" ON "stock_cuttings"("business_id", "no");
CREATE UNIQUE INDEX "stock_cuttings_account_id_request_id_key" ON "stock_cuttings"("account_id", "request_id");
CREATE INDEX "stock_cuttings_branch_id_business_date_idx" ON "stock_cuttings"("branch_id", "business_date");
CREATE INDEX "stock_cuttings_product_id_business_date_idx" ON "stock_cuttings"("product_id", "business_date");
ALTER TABLE "stock_cuttings" ADD CONSTRAINT "stock_cuttings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_cuttings" ADD CONSTRAINT "stock_cuttings_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "stock_cutting_lines" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "cutting_id" UUID NOT NULL,
    "sort_order" INTEGER NOT NULL,
    "product_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit_id" UUID NOT NULL,
    "base_quantity" DECIMAL(18,4) NOT NULL,
    "base_unit_id" UUID NOT NULL,
    "cost_share_bp" INTEGER,
    "cost" DECIMAL(18,6) NOT NULL DEFAULT 0,
    "lot_no" TEXT,

    CONSTRAINT "stock_cutting_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_cutting_lines_quantity_check" CHECK ("base_quantity" > 0),
    CONSTRAINT "stock_cutting_lines_share_check" CHECK ("cost_share_bp" IS NULL OR "cost_share_bp" BETWEEN 0 AND 10000)
);
CREATE UNIQUE INDEX "stock_cutting_lines_cutting_id_product_id_key" ON "stock_cutting_lines"("cutting_id", "product_id");
CREATE INDEX "stock_cutting_lines_account_id_idx" ON "stock_cutting_lines"("account_id");
ALTER TABLE "stock_cutting_lines" ADD CONSTRAINT "stock_cutting_lines_account_id_cutting_id_fkey" FOREIGN KEY ("account_id", "cutting_id") REFERENCES "stock_cuttings"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "stock_cuttings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_cuttings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_cuttings"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "stock_cutting_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_cutting_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_cutting_lines"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
