-- Kardo üstünlük turu, ikinci tur (satın alma): talep → sipariş → teslim alma → fatura eşleme,
-- tedarikçi teslim takvimi, sipariş önerisi ayarları.

CREATE TABLE "purchase_settings" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    -- Bu tutarın (kuruş) üstündeki siparişi oluşturan kişi onaylayamaz (dört göz). Boş: sınır yok.
    "approval_limit" INTEGER,
    -- Sipariş önerisi: kaç günlük ihtiyaç karşılansın, ortalama tüketim kaç güne bakılarak hesaplansın.
    "cover_days" INTEGER NOT NULL DEFAULT 7,
    "history_days" INTEGER NOT NULL DEFAULT 28,
    -- Fatura eşlemede fiyat farkı uyarı eşiği (binde; 20 = %2).
    "price_tolerance" INTEGER NOT NULL DEFAULT 20,
    "updated_by_name" TEXT NOT NULL DEFAULT '',
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "purchase_settings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "supplier_delivery_schedules" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "supplier_id" UUID NOT NULL,
    -- Teslim günleri: 1 = Pazartesi … 7 = Pazar. Boş dizi: her gün.
    "weekdays" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
    -- Siparişten teslime en az gün.
    "lead_days" INTEGER NOT NULL DEFAULT 1,
    "min_order_amount" INTEGER,
    "email" TEXT,
    "note" TEXT,
    "updated_by_name" TEXT NOT NULL DEFAULT '',
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "supplier_delivery_schedules_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "purchase_requests" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'SUBMITTED',
    "needed_by" DATE,
    "note" TEXT,
    "requested_by_id" UUID,
    "requested_by_name" TEXT NOT NULL,
    "decided_by_id" UUID,
    "decided_by_name" TEXT,
    "decided_at" TIMESTAMP(3),
    "decision_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "purchase_requests_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "purchase_request_lines" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "request_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    "note" TEXT,
    "order_id" UUID,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "purchase_request_lines_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "purchase_orders" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "supplier_id" UUID NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "source" TEXT NOT NULL DEFAULT 'MANUAL',
    "order_date" DATE NOT NULL,
    "expected_date" DATE,
    "note" TEXT,
    -- KDV hariç tahmini tutar (kuruş).
    "total_amount" INTEGER NOT NULL DEFAULT 0,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "approved_by_id" UUID,
    "approved_by_name" TEXT,
    "approved_at" TIMESTAMP(3),
    "sent_at" TIMESTAMP(3),
    "sent_by_name" TEXT,
    "closed_at" TIMESTAMP(3),
    "closed_by_name" TEXT,
    "close_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "purchase_orders_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "purchase_order_lines" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    "unit_id" UUID NOT NULL,
    "quantity" DECIMAL(18,4) NOT NULL,
    -- Satır birimi başına KDV hariç fiyat (kuruş).
    "unit_price" DECIMAL(16,2),
    "received_quantity" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "note" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "purchase_order_lines_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "purchase_receipts" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "warehouse_id" UUID NOT NULL,
    "stock_entry_id" UUID,
    "receipt_date" DATE NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "note" TEXT,
    "received_by_id" UUID,
    "received_by_name" TEXT NOT NULL,
    "cancelled_at" TIMESTAMP(3),
    "cancelled_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "purchase_receipts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "purchase_receipt_lines" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "receipt_id" UUID NOT NULL,
    "order_line_id" UUID NOT NULL,
    "product_id" UUID NOT NULL,
    -- Sipariş satırının biriminde.
    "quantity" DECIMAL(18,4) NOT NULL,
    "unit_price" DECIMAL(16,2),
    CONSTRAINT "purchase_receipt_lines_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "purchase_invoice_matches" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "order_id" UUID NOT NULL,
    "invoice_id" UUID NOT NULL,
    "quantity_diff" BOOLEAN NOT NULL DEFAULT false,
    "price_diff" BOOLEAN NOT NULL DEFAULT false,
    -- Eşleme anındaki satır karşılaştırması (sonradan değişse de kanıt kalır).
    "summary" JSONB NOT NULL,
    "note" TEXT,
    "matched_by_id" UUID,
    "matched_by_name" TEXT NOT NULL,
    "matched_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "purchase_invoice_matches_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "purchase_settings_account_id_id_key" ON "purchase_settings"("account_id", "id");
CREATE UNIQUE INDEX "purchase_settings_business_id_key" ON "purchase_settings"("business_id");
CREATE INDEX "purchase_settings_account_id_idx" ON "purchase_settings"("account_id");
CREATE UNIQUE INDEX "supplier_delivery_schedules_account_id_id_key" ON "supplier_delivery_schedules"("account_id", "id");
CREATE UNIQUE INDEX "supplier_delivery_schedules_business_id_supplier_id_key" ON "supplier_delivery_schedules"("business_id", "supplier_id");
CREATE INDEX "supplier_delivery_schedules_account_id_idx" ON "supplier_delivery_schedules"("account_id");
CREATE UNIQUE INDEX "purchase_requests_account_id_id_key" ON "purchase_requests"("account_id", "id");
CREATE UNIQUE INDEX "purchase_requests_business_id_number_key" ON "purchase_requests"("business_id", "number");
CREATE INDEX "purchase_requests_account_id_idx" ON "purchase_requests"("account_id");
CREATE INDEX "purchase_requests_branch_id_status_idx" ON "purchase_requests"("branch_id", "status");
CREATE UNIQUE INDEX "purchase_request_lines_account_id_id_key" ON "purchase_request_lines"("account_id", "id");
CREATE INDEX "purchase_request_lines_account_id_idx" ON "purchase_request_lines"("account_id");
CREATE INDEX "purchase_request_lines_request_id_idx" ON "purchase_request_lines"("request_id");
CREATE INDEX "purchase_request_lines_order_id_idx" ON "purchase_request_lines"("order_id");
CREATE UNIQUE INDEX "purchase_orders_account_id_id_key" ON "purchase_orders"("account_id", "id");
CREATE UNIQUE INDEX "purchase_orders_business_id_number_key" ON "purchase_orders"("business_id", "number");
CREATE INDEX "purchase_orders_account_id_idx" ON "purchase_orders"("account_id");
CREATE INDEX "purchase_orders_branch_id_status_idx" ON "purchase_orders"("branch_id", "status");
CREATE INDEX "purchase_orders_supplier_id_order_date_idx" ON "purchase_orders"("supplier_id", "order_date");
CREATE UNIQUE INDEX "purchase_order_lines_account_id_id_key" ON "purchase_order_lines"("account_id", "id");
CREATE INDEX "purchase_order_lines_account_id_idx" ON "purchase_order_lines"("account_id");
CREATE INDEX "purchase_order_lines_order_id_idx" ON "purchase_order_lines"("order_id");
CREATE INDEX "purchase_order_lines_product_id_idx" ON "purchase_order_lines"("product_id");
CREATE UNIQUE INDEX "purchase_receipts_account_id_id_key" ON "purchase_receipts"("account_id", "id");
CREATE INDEX "purchase_receipts_account_id_idx" ON "purchase_receipts"("account_id");
CREATE INDEX "purchase_receipts_order_id_idx" ON "purchase_receipts"("order_id");
CREATE UNIQUE INDEX "purchase_receipt_lines_account_id_id_key" ON "purchase_receipt_lines"("account_id", "id");
CREATE INDEX "purchase_receipt_lines_account_id_idx" ON "purchase_receipt_lines"("account_id");
CREATE INDEX "purchase_receipt_lines_receipt_id_idx" ON "purchase_receipt_lines"("receipt_id");
CREATE UNIQUE INDEX "purchase_invoice_matches_account_id_id_key" ON "purchase_invoice_matches"("account_id", "id");
CREATE UNIQUE INDEX "purchase_invoice_matches_invoice_id_key" ON "purchase_invoice_matches"("invoice_id");
CREATE INDEX "purchase_invoice_matches_account_id_idx" ON "purchase_invoice_matches"("account_id");
CREATE INDEX "purchase_invoice_matches_order_id_idx" ON "purchase_invoice_matches"("order_id");

-- Hesap ve hesap içi bütünlük.
ALTER TABLE "purchase_settings" ADD CONSTRAINT "purchase_settings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_settings" ADD CONSTRAINT "purchase_settings_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "supplier_delivery_schedules" ADD CONSTRAINT "supplier_delivery_schedules_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "supplier_delivery_schedules" ADD CONSTRAINT "supplier_delivery_schedules_account_id_supplier_id_fkey" FOREIGN KEY ("account_id", "supplier_id") REFERENCES "ledger_parties"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_account_id_warehouse_id_fkey" FOREIGN KEY ("account_id", "warehouse_id") REFERENCES "stock_warehouses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_request_lines" ADD CONSTRAINT "purchase_request_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_request_lines" ADD CONSTRAINT "purchase_request_lines_account_id_request_id_fkey" FOREIGN KEY ("account_id", "request_id") REFERENCES "purchase_requests"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_request_lines" ADD CONSTRAINT "purchase_request_lines_account_id_product_id_fkey" FOREIGN KEY ("account_id", "product_id") REFERENCES "stock_products"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_account_id_warehouse_id_fkey" FOREIGN KEY ("account_id", "warehouse_id") REFERENCES "stock_warehouses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_account_id_supplier_id_fkey" FOREIGN KEY ("account_id", "supplier_id") REFERENCES "ledger_parties"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_account_id_order_id_fkey" FOREIGN KEY ("account_id", "order_id") REFERENCES "purchase_orders"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_account_id_product_id_fkey" FOREIGN KEY ("account_id", "product_id") REFERENCES "stock_products"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_request_lines" ADD CONSTRAINT "purchase_request_lines_account_id_order_id_fkey" FOREIGN KEY ("account_id", "order_id") REFERENCES "purchase_orders"("account_id", "id") ON DELETE SET NULL ("order_id") ON UPDATE CASCADE;
ALTER TABLE "purchase_receipts" ADD CONSTRAINT "purchase_receipts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_receipts" ADD CONSTRAINT "purchase_receipts_account_id_order_id_fkey" FOREIGN KEY ("account_id", "order_id") REFERENCES "purchase_orders"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_receipt_lines" ADD CONSTRAINT "purchase_receipt_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_receipt_lines" ADD CONSTRAINT "purchase_receipt_lines_account_id_receipt_id_fkey" FOREIGN KEY ("account_id", "receipt_id") REFERENCES "purchase_receipts"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_receipt_lines" ADD CONSTRAINT "purchase_receipt_lines_account_id_order_line_id_fkey" FOREIGN KEY ("account_id", "order_line_id") REFERENCES "purchase_order_lines"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_invoice_matches" ADD CONSTRAINT "purchase_invoice_matches_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_invoice_matches" ADD CONSTRAINT "purchase_invoice_matches_account_id_order_id_fkey" FOREIGN KEY ("account_id", "order_id") REFERENCES "purchase_orders"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "purchase_invoice_matches" ADD CONSTRAINT "purchase_invoice_matches_account_id_invoice_id_fkey" FOREIGN KEY ("account_id", "invoice_id") REFERENCES "ledger_invoices"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Değer kuralları.
ALTER TABLE "purchase_settings" ADD CONSTRAINT "purchase_settings_values_check"
  CHECK (("approval_limit" IS NULL OR "approval_limit" >= 0) AND "cover_days" BETWEEN 1 AND 90 AND "history_days" BETWEEN 7 AND 180 AND "price_tolerance" BETWEEN 0 AND 500);
ALTER TABLE "supplier_delivery_schedules" ADD CONSTRAINT "supplier_delivery_schedules_values_check"
  CHECK ("lead_days" BETWEEN 0 AND 60 AND "weekdays" <@ ARRAY[1,2,3,4,5,6,7] AND ("min_order_amount" IS NULL OR "min_order_amount" >= 0));
ALTER TABLE "purchase_requests" ADD CONSTRAINT "purchase_requests_values_check"
  CHECK ("number" > 0 AND "status" IN ('SUBMITTED', 'APPROVED', 'REJECTED', 'ORDERED', 'CANCELLED'));
ALTER TABLE "purchase_request_lines" ADD CONSTRAINT "purchase_request_lines_quantity_check" CHECK ("quantity" > 0);
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_values_check"
  CHECK ("number" > 0 AND "total_amount" >= 0
    AND "status" IN ('DRAFT', 'APPROVED', 'SENT', 'PARTIAL', 'RECEIVED', 'CLOSED', 'CANCELLED')
    AND "source" IN ('MANUAL', 'REQUEST', 'SUGGESTION')
    AND ("status" IN ('DRAFT', 'CANCELLED') OR "approved_at" IS NOT NULL));
ALTER TABLE "purchase_order_lines" ADD CONSTRAINT "purchase_order_lines_values_check"
  CHECK ("quantity" > 0 AND "received_quantity" >= 0 AND ("unit_price" IS NULL OR "unit_price" >= 0));
ALTER TABLE "purchase_receipts" ADD CONSTRAINT "purchase_receipts_status_check" CHECK ("status" IN ('ACTIVE', 'CANCELLED'));
ALTER TABLE "purchase_receipt_lines" ADD CONSTRAINT "purchase_receipt_lines_quantity_check" CHECK ("quantity" > 0);

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "purchase_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "purchase_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "purchase_settings"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "supplier_delivery_schedules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "supplier_delivery_schedules" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "supplier_delivery_schedules"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "purchase_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "purchase_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "purchase_requests"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "purchase_request_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "purchase_request_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "purchase_request_lines"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "purchase_orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "purchase_orders" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "purchase_orders"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "purchase_order_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "purchase_order_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "purchase_order_lines"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "purchase_receipts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "purchase_receipts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "purchase_receipts"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "purchase_receipt_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "purchase_receipt_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "purchase_receipt_lines"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "purchase_invoice_matches" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "purchase_invoice_matches" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "purchase_invoice_matches"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
