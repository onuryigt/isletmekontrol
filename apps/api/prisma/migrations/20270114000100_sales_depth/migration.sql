-- 38. aşama: satış verisini derinleştirme.
-- Fiş, kalem ve ödemede isteğe bağlı ek alanlar; silinen kalemler, sayılmayan
-- ödemeler, fiyat değişiklikleri ve ürün rapor grupları; şubenin iş günü kuralı.

-- İş günü: gece yarısından sonraki bu saate kadar olan satışlar önceki güne yazılır.
ALTER TABLE "branches" ADD COLUMN "day_cutoff_hour" INTEGER;
ALTER TABLE "branches" ADD CONSTRAINT "branches_day_cutoff_hour_check" CHECK ("day_cutoff_hour" BETWEEN 0 AND 12);

ALTER TABLE "sales"
  ADD COLUMN "business_date" DATE,
  ADD COLUMN "given_business_date" DATE,
  ADD COLUMN "table_name" TEXT,
  ADD COLUMN "table_section" TEXT,
  ADD COLUMN "table_key" TEXT,
  ADD COLUMN "guest_count" INTEGER,
  ADD COLUMN "channel" TEXT,
  ADD COLUMN "channel_key" TEXT,
  ADD COLUMN "order_type" TEXT,
  ADD COLUMN "tip_total" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "service_charge" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "treat_total" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "discount_name" TEXT,
  ADD COLUMN "discount_reason" TEXT,
  ADD COLUMN "cancel_note" TEXT,
  ADD COLUMN "cancelled_by_ref" TEXT,
  ADD COLUMN "cancelled_by_name" TEXT,
  ADD COLUMN "device_name" TEXT,
  ADD COLUMN "device_key" TEXT,
  ADD COLUMN "opened_at" TIMESTAMP(3),
  ADD COLUMN "closed_at" TIMESTAMP(3);
ALTER TABLE "sales"
  ADD CONSTRAINT "sales_guest_count_check" CHECK ("guest_count" IS NULL OR "guest_count" BETWEEN 0 AND 10000),
  ADD CONSTRAINT "sales_order_type_check" CHECK ("order_type" IS NULL OR "order_type" IN ('DINE_IN', 'TAKEAWAY', 'DELIVERY')),
  ADD CONSTRAINT "sales_extra_amounts_check" CHECK ("tip_total" >= 0 AND "service_charge" >= 0 AND "treat_total" >= 0);

ALTER TABLE "sale_items"
  ADD COLUMN "treat" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "in_bundle" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "gross_total" INTEGER,
  ADD COLUMN "discount_total" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "discount_name" TEXT,
  ADD COLUMN "discount_reason" TEXT,
  ADD COLUMN "note" TEXT;

ALTER TABLE "sale_payments"
  ADD COLUMN "bank_name" TEXT,
  ADD COLUMN "auth_code" TEXT,
  ADD COLUMN "reference_no" TEXT,
  ADD COLUMN "terminal_id" TEXT,
  ADD COLUMN "batch_no" TEXT,
  ADD COLUMN "card_last4" TEXT,
  ADD COLUMN "origin" TEXT,
  ADD COLUMN "paid_at" TIMESTAMP(3),
  ADD COLUMN "staff_ref" TEXT,
  ADD COLUMN "staff_name" TEXT;

-- Fişten silinen kalemler (satış değildir; ciroya ve ürün adetlerine girmez).
CREATE TABLE "sale_removed_items" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "sale_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "product_code" TEXT,
    "product_key" TEXT,
    "category_key" TEXT,
    "quantity" DECIMAL(12,3) NOT NULL,
    "unit_price" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,
    "waste" BOOLEAN NOT NULL DEFAULT false,
    "sent_to_kitchen" BOOLEAN,
    "reason" TEXT,
    "note" TEXT,
    "removed_at" TIMESTAMP(3),
    "removed_by_ref" TEXT,
    "removed_by_name" TEXT,
    "removed_by_membership_id" UUID,
    "staff_ref" TEXT,
    "staff_name" TEXT,

    CONSTRAINT "sale_removed_items_pkey" PRIMARY KEY ("id")
);

-- Sayılmayan ödemeler: başarısız, bekleyen ya da silinmiş ödeme kayıtları.
CREATE TABLE "sale_void_payments" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "sale_id" UUID NOT NULL,
    "method" "SalePaymentMethod" NOT NULL,
    "label" TEXT,
    "amount" INTEGER NOT NULL,
    "state" TEXT NOT NULL,
    "bank_name" TEXT,
    "auth_code" TEXT,
    "reference_no" TEXT,
    "terminal_id" TEXT,
    "batch_no" TEXT,
    "card_last4" TEXT,
    "origin" TEXT,
    "paid_at" TIMESTAMP(3),
    "staff_name" TEXT,
    "removed_by_name" TEXT,

    CONSTRAINT "sale_void_payments_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "sale_void_payments_state_check" CHECK ("state" IN ('FAILED', 'PENDING', 'REMOVED'))
);

-- Kasadan gelen ürün fiyatı değişiklikleri.
CREATE TABLE "sale_price_changes" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "external_id" TEXT NOT NULL,
    "product_name" TEXT NOT NULL,
    "product_code" TEXT,
    "product_key" TEXT NOT NULL,
    "category" TEXT,
    "old_price" INTEGER NOT NULL,
    "new_price" INTEGER NOT NULL,
    "reason" TEXT,
    "changed_by_ref" TEXT,
    "changed_by_name" TEXT,
    "changed_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sale_price_changes_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "sale_price_changes_price_check" CHECK ("old_price" >= 0 AND "new_price" >= 0)
);

-- Ürün rapor grupları: özel ürün kümesi ve muhasebe grup kodu.
CREATE TABLE "product_report_groups" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "accounting_code" TEXT,
    "description" TEXT,
    "created_by_id" UUID,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_report_groups_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "product_report_group_items" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "group_id" UUID NOT NULL,
    "product_key" TEXT NOT NULL,
    "product_name" TEXT NOT NULL,

    CONSTRAINT "product_report_group_items_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "sales_branch_id_business_date_idx" ON "sales"("branch_id", "business_date");
CREATE INDEX "sales_branch_id_table_key_idx" ON "sales"("branch_id", "table_key");
CREATE INDEX "sale_removed_items_account_id_idx" ON "sale_removed_items"("account_id");
CREATE INDEX "sale_removed_items_sale_id_idx" ON "sale_removed_items"("sale_id");
CREATE INDEX "sale_void_payments_account_id_idx" ON "sale_void_payments"("account_id");
CREATE INDEX "sale_void_payments_sale_id_idx" ON "sale_void_payments"("sale_id");
CREATE INDEX "sale_price_changes_account_id_idx" ON "sale_price_changes"("account_id");
CREATE INDEX "sale_price_changes_branch_id_changed_at_idx" ON "sale_price_changes"("branch_id", "changed_at");
CREATE UNIQUE INDEX "sale_price_changes_source_id_external_id_key" ON "sale_price_changes"("source_id", "external_id");
CREATE INDEX "product_report_groups_account_id_idx" ON "product_report_groups"("account_id");
CREATE UNIQUE INDEX "product_report_groups_account_id_id_key" ON "product_report_groups"("account_id", "id");
CREATE INDEX "product_report_group_items_account_id_idx" ON "product_report_group_items"("account_id");
CREATE UNIQUE INDEX "product_report_group_items_group_id_product_key_key" ON "product_report_group_items"("group_id", "product_key");
CREATE INDEX "product_report_group_items_product_key_idx" ON "product_report_group_items"("product_key");

ALTER TABLE "sale_removed_items" ADD CONSTRAINT "sale_removed_items_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sale_removed_items" ADD CONSTRAINT "sale_removed_items_account_id_sale_id_fkey" FOREIGN KEY ("account_id", "sale_id") REFERENCES "sales"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sale_removed_items" ADD CONSTRAINT "sale_removed_items_removed_by_membership_id_fkey" FOREIGN KEY ("removed_by_membership_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "sale_void_payments" ADD CONSTRAINT "sale_void_payments_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sale_void_payments" ADD CONSTRAINT "sale_void_payments_account_id_sale_id_fkey" FOREIGN KEY ("account_id", "sale_id") REFERENCES "sales"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sale_price_changes" ADD CONSTRAINT "sale_price_changes_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sale_price_changes" ADD CONSTRAINT "sale_price_changes_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sale_price_changes" ADD CONSTRAINT "sale_price_changes_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sale_price_changes" ADD CONSTRAINT "sale_price_changes_account_id_source_id_fkey" FOREIGN KEY ("account_id", "source_id") REFERENCES "sales_sources"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_report_groups" ADD CONSTRAINT "product_report_groups_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_report_group_items" ADD CONSTRAINT "product_report_group_items_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "product_report_group_items" ADD CONSTRAINT "product_report_group_items_account_id_group_id_fkey" FOREIGN KEY ("account_id", "group_id") REFERENCES "product_report_groups"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "sale_removed_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sale_removed_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "sale_removed_items"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "sale_void_payments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sale_void_payments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "sale_void_payments"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "sale_price_changes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sale_price_changes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "sale_price_changes"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "product_report_groups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "product_report_groups" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "product_report_groups"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "product_report_group_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "product_report_group_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "product_report_group_items"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- İş günü: fişin şube saatindeki günü, şubenin kesim saati kadar geri alınarak
-- bulunur. Kesim saati şubede yazılıysa o; değilse çalışma saatleri gece
-- yarısını geçiyorsa kapanış saati; ikisi de yoksa takvim günü. Kasa iş gününü
-- kendisi gönderdiyse (given_business_date) o geçerlidir. Her yazımda tetikleyici
-- hesaplar: içe aktarma, gönderim, çekme ve deneme verisi aynı kurala uyar.
CREATE FUNCTION sale_set_business_date() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  tz text;
  cutoff int;
BEGIN
  IF NEW.given_business_date IS NOT NULL THEN
    NEW.business_date := NEW.given_business_date;
    RETURN NEW;
  END IF;
  SELECT COALESCE(br.timezone, b.timezone),
         COALESCE(br.day_cutoff_hour * 60, CASE WHEN t.close_hour < t.open_hour THEN t.close_hour * 60 END, 0)
    INTO tz, cutoff
    FROM branches br
    JOIN businesses b ON b.id = br.business_id
    LEFT JOIN branch_sales_targets t ON t.branch_id = br.id
    WHERE br.id = NEW.branch_id;
  NEW.business_date := (((NEW.sold_at AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(tz, 'Europe/Istanbul')) - make_interval(mins => COALESCE(cutoff, 0)))::date;
  RETURN NEW;
END $$;

CREATE TRIGGER sales_business_date
  BEFORE INSERT OR UPDATE OF sold_at, branch_id, given_business_date ON "sales"
  FOR EACH ROW EXECUTE FUNCTION sale_set_business_date();

-- Var olan fişler: aynı kuralla doldurulur.
UPDATE "sales" s
  SET business_date = (((s.sold_at AT TIME ZONE 'UTC') AT TIME ZONE COALESCE(br.timezone, b.timezone, 'Europe/Istanbul'))
    - make_interval(mins => COALESCE(CASE WHEN t.close_hour < t.open_hour THEN t.close_hour * 60 END, 0)))::date
  FROM branches br
  JOIN businesses b ON b.id = br.business_id
  LEFT JOIN branch_sales_targets t ON t.branch_id = br.id
  WHERE br.id = s.branch_id;
