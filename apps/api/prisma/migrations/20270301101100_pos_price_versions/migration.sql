-- Fiyat versiyonları: fiyat değişiklikleri önce tek açık taslakta toplanır,
-- sonra birlikte hemen ya da ileri bir tarihte yayınlanır. Yayın mevcut ileri
-- tarihli fiyat kayıtlarıyla (pos_menu_price_schedules) yapılır.

CREATE TABLE "pos_price_versions" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "number" INTEGER NOT NULL,
    "name" TEXT,
    -- DRAFT, SCHEDULED, PUBLISHED, FAILED, DISCARDED
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "effective_at" TIMESTAMP(3),
    "published_at" TIMESTAMP(3),
    "failure" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT,
    "published_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_price_versions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pos_price_versions_status_check" CHECK ("status" IN ('DRAFT', 'SCHEDULED', 'PUBLISHED', 'FAILED', 'DISCARDED'))
);

CREATE UNIQUE INDEX "pos_price_versions_account_id_id_key" ON "pos_price_versions"("account_id", "id");
CREATE UNIQUE INDEX "pos_price_versions_business_id_number_key" ON "pos_price_versions"("business_id", "number");
CREATE INDEX "pos_price_versions_account_id_idx" ON "pos_price_versions"("account_id");
CREATE INDEX "pos_price_versions_business_id_status_idx" ON "pos_price_versions"("business_id", "status");
-- İşletmede en çok bir açık taslak.
CREATE UNIQUE INDEX "pos_price_versions_one_draft" ON "pos_price_versions"("business_id") WHERE "status" = 'DRAFT';

ALTER TABLE "pos_price_versions" ADD CONSTRAINT "pos_price_versions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pos_price_versions" ADD CONSTRAINT "pos_price_versions_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "pos_price_version_items" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "version_id" UUID NOT NULL,
    "item_id" UUID NOT NULL,
    -- Boş: işletmenin varsayılan (merkez) fiyatı.
    "branch_id" UUID,
    "old_price" INTEGER NOT NULL,
    "new_price" INTEGER NOT NULL,
    "schedule_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pos_price_version_items_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "pos_price_version_items_price_check" CHECK ("new_price" >= 0 AND "old_price" >= 0)
);

CREATE INDEX "pos_price_version_items_account_id_idx" ON "pos_price_version_items"("account_id");
CREATE INDEX "pos_price_version_items_version_id_idx" ON "pos_price_version_items"("version_id");
CREATE INDEX "pos_price_version_items_item_id_idx" ON "pos_price_version_items"("item_id");
-- Bir versiyonda ürün ve kapsam (şube ya da merkez) başına tek kalem.
CREATE UNIQUE INDEX "pos_price_version_items_scope_key" ON "pos_price_version_items"("version_id", "item_id", "branch_id") NULLS NOT DISTINCT;

ALTER TABLE "pos_price_version_items" ADD CONSTRAINT "pos_price_version_items_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pos_price_version_items" ADD CONSTRAINT "pos_price_version_items_version_fkey" FOREIGN KEY ("account_id", "version_id") REFERENCES "pos_price_versions"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pos_price_version_items" ADD CONSTRAINT "pos_price_version_items_item_fkey" FOREIGN KEY ("account_id", "item_id") REFERENCES "pos_menu_items"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pos_price_version_items" ADD CONSTRAINT "pos_price_version_items_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "pos_price_versions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_price_versions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pos_price_versions" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "pos_price_version_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_price_version_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pos_price_version_items" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
