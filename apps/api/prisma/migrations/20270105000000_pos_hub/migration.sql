-- 34. aşama: kasa bağlantı merkezi (kasadan çekme, eşlemeler, garson eşlemesi, Z raporu mutabakatı, tazelik).
-- CreateEnum
CREATE TYPE "PosMappingKind" AS ENUM ('PRODUCT', 'CATEGORY', 'TAX', 'PAYMENT', 'STAFF');

-- CreateEnum
CREATE TYPE "PosDayCloseOrigin" AS ENUM ('MANUAL', 'PUSH', 'PULL');

-- AlterEnum
ALTER TYPE "SalesSourceKind" ADD VALUE 'PULL';

-- AlterTable
ALTER TABLE "sales_sources" ADD COLUMN     "adapter" TEXT,
ADD COLUMN     "config" JSONB,
ADD COLUMN     "last_data_at" TIMESTAMP(3),
ADD COLUMN     "last_sync_at" TIMESTAMP(3),
ADD COLUMN     "last_sync_error" TEXT,
ADD COLUMN     "last_sync_ok_at" TIMESTAMP(3),
ADD COLUMN     "next_sync_at" TIMESTAMP(3),
ADD COLUMN     "reconcile_tolerance" INTEGER NOT NULL DEFAULT 100,
ADD COLUMN     "secret_enc" TEXT,
ADD COLUMN     "stale_after_minutes" INTEGER,
ADD COLUMN     "stale_notified_at" TIMESTAMP(3),
ADD COLUMN     "sync_every_minutes" INTEGER NOT NULL DEFAULT 15,
ADD COLUMN     "sync_failures" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "sync_state" JSONB;

-- AlterTable
ALTER TABLE "sales" ADD COLUMN     "staff_membership_id" UUID,
ADD COLUMN     "staff_name" TEXT,
ADD COLUMN     "staff_ref" TEXT;

-- AlterTable
ALTER TABLE "sale_items" ADD COLUMN     "category_id" UUID,
ADD COLUMN     "category_key" TEXT,
ADD COLUMN     "product_key" TEXT,
ADD COLUMN     "staff_membership_id" UUID,
ADD COLUMN     "staff_name" TEXT,
ADD COLUMN     "staff_ref" TEXT,
ADD COLUMN     "tax_key" TEXT,
ADD COLUMN     "tax_label" TEXT,
ADD COLUMN     "tax_rate_bp" INTEGER;

-- AlterTable
ALTER TABLE "sale_payments" ADD COLUMN     "label_key" TEXT;

-- CreateTable
CREATE TABLE "product_categories" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_categories_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_mappings" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "kind" "PosMappingKind" NOT NULL,
    "external_key" TEXT NOT NULL,
    "external_label" TEXT NOT NULL,
    "seen_count" INTEGER NOT NULL DEFAULT 0,
    "first_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_seen_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "category_id" UUID,
    "tax_rate_bp" INTEGER,
    "payment_method" "SalePaymentMethod",
    "membership_id" UUID,
    "ignored" BOOLEAN NOT NULL DEFAULT false,
    "auto" BOOLEAN NOT NULL DEFAULT false,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_mappings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_day_closes" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "source_id" UUID,
    "business_date" DATE NOT NULL,
    "z_no" TEXT,
    "total" INTEGER NOT NULL,
    "receipt_count" INTEGER,
    "cash_total" INTEGER,
    "card_total" INTEGER,
    "origin" "PosDayCloseOrigin" NOT NULL,
    "note" TEXT,
    "entered_by_id" UUID,
    "entered_by_name" TEXT,
    "notified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_day_closes_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "product_categories_account_id_idx" ON "product_categories"("account_id");

-- CreateIndex
CREATE INDEX "product_categories_business_id_idx" ON "product_categories"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "product_categories_account_id_id_key" ON "product_categories"("account_id", "id");

-- CreateIndex
CREATE INDEX "pos_mappings_account_id_idx" ON "pos_mappings"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "pos_mappings_source_id_kind_external_key_key" ON "pos_mappings"("source_id", "kind", "external_key");

-- CreateIndex
CREATE INDEX "pos_day_closes_account_id_idx" ON "pos_day_closes"("account_id");

-- CreateIndex
CREATE INDEX "pos_day_closes_branch_id_business_date_idx" ON "pos_day_closes"("branch_id", "business_date");

-- CreateIndex
CREATE INDEX "sales_staff_membership_id_idx" ON "sales"("staff_membership_id");

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_staff_membership_id_fkey" FOREIGN KEY ("staff_membership_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "product_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_staff_membership_id_fkey" FOREIGN KEY ("staff_membership_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_categories" ADD CONSTRAINT "product_categories_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_categories" ADD CONSTRAINT "product_categories_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_mappings" ADD CONSTRAINT "pos_mappings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_mappings" ADD CONSTRAINT "pos_mappings_account_id_source_id_fkey" FOREIGN KEY ("account_id", "source_id") REFERENCES "sales_sources"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_mappings" ADD CONSTRAINT "pos_mappings_category_id_fkey" FOREIGN KEY ("category_id") REFERENCES "product_categories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_mappings" ADD CONSTRAINT "pos_mappings_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_day_closes" ADD CONSTRAINT "pos_day_closes_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_day_closes" ADD CONSTRAINT "pos_day_closes_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_day_closes" ADD CONSTRAINT "pos_day_closes_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pos_day_closes" ADD CONSTRAINT "pos_day_closes_account_id_source_id_fkey" FOREIGN KEY ("account_id", "source_id") REFERENCES "sales_sources"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Değer kuralları.
ALTER TABLE "sales_sources" ADD CONSTRAINT "sales_sources_sync_check"
  CHECK ("sync_every_minutes" BETWEEN 5 AND 1440
     AND ("stale_after_minutes" IS NULL OR "stale_after_minutes" BETWEEN 15 AND 20160)
     AND "reconcile_tolerance" BETWEEN 0 AND 100000
     AND "sync_failures" >= 0);
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_tax_rate_check"
  CHECK ("tax_rate_bp" IS NULL OR "tax_rate_bp" BETWEEN 0 AND 10000);
ALTER TABLE "pos_mappings" ADD CONSTRAINT "pos_mappings_values_check"
  CHECK (("tax_rate_bp" IS NULL OR "tax_rate_bp" BETWEEN 0 AND 10000)
     AND "seen_count" >= 0
     AND length("external_key") BETWEEN 1 AND 200
     AND length("external_label") BETWEEN 1 AND 200);
ALTER TABLE "pos_day_closes" ADD CONSTRAINT "pos_day_closes_values_check"
  CHECK ("receipt_count" IS NULL OR "receipt_count" >= 0);
ALTER TABLE "product_categories" ADD CONSTRAINT "product_categories_name_check"
  CHECK (length(btrim("name")) BETWEEN 1 AND 80);

-- Aynı kaynak, gün ve Z numarası bir kez: gönderim ve çekme tekrar edince günceller.
CREATE UNIQUE INDEX "pos_day_closes_identity_key" ON "pos_day_closes"
  ("branch_id", "business_date", COALESCE("source_id", '00000000-0000-0000-0000-000000000000'::uuid), COALESCE("z_no", ''));

-- Satır ve fiş eşlemesi sorguları için.
CREATE INDEX "sale_items_staff_membership_id_idx" ON "sale_items"("staff_membership_id");
CREATE INDEX "pos_mappings_membership_id_idx" ON "pos_mappings"("membership_id");
CREATE INDEX "sales_sources_next_sync_at_idx" ON "sales_sources"("next_sync_at");

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "product_categories" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "product_categories" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "product_categories"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "pos_mappings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_mappings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pos_mappings"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "pos_day_closes" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_day_closes" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pos_day_closes"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- (Yeni enum değeri aynı işlemde kullanılamaz; bu yüzden metin karşılaştırması.)
-- Arka plan işi (çekme, tazelik ve Z uyarısı) hangi hesaplara bakacağını bilsin.
-- Yalnızca hesap kimliklerini döner; içerik her hesabın kendi bağlamında okunur.
CREATE OR REPLACE FUNCTION pos_hub_account_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT s.account_id FROM sales_sources s
  WHERE s.archived_at IS NULL
    AND (s.kind::text = 'PULL' OR s.stale_after_minutes IS NOT NULL)
  UNION
  SELECT DISTINCT z.account_id FROM pos_day_closes z
  WHERE z.notified_at IS NULL AND z.created_at > now() - interval '3 days'
$$;
REVOKE ALL ON FUNCTION pos_hub_account_ids() FROM PUBLIC;

-- Yeni izin mevcut rollere (bkz. 20270104000000_bonus). Modül (POS_HUB)
-- yeni ve eski bütün hesaplarda kapalı başlar.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, p.scope::"PermissionScope"
FROM "roles" r
JOIN (VALUES
  ('OWNER', 'POS_HUB_MANAGE', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'POS_HUB_MANAGE', 'BUSINESS'),
  ('BRANCH_MANAGER', 'POS_HUB_MANAGE', 'BRANCH')
) AS p(template, permission, scope)
  ON (p.template = 'OWNER' AND r."is_owner") OR (p.template <> 'OWNER' AND r."template_key" = p.template)
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
