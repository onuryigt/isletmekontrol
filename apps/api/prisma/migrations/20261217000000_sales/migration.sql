-- 7. aşama: kasa markasından bağımsız satış verisi (kaynak, anahtar, içe aktarma, fiş, ürün, ödeme).
-- CreateEnum
CREATE TYPE "SalesSourceKind" AS ENUM ('FILE', 'API');

-- CreateEnum
CREATE TYPE "SaleType" AS ENUM ('SALE', 'RETURN');

-- CreateEnum
CREATE TYPE "SaleStatus" AS ENUM ('COMPLETED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "SalePaymentMethod" AS ENUM ('CASH', 'CARD', 'MEAL_CARD', 'ONLINE', 'OTHER');

-- CreateTable
CREATE TABLE "sales_sources" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID,
    "name" TEXT NOT NULL,
    "kind" "SalesSourceKind" NOT NULL,
    "mapping" JSONB,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sales_sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_api_keys" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "key_hash" TEXT NOT NULL,
    "created_by_id" UUID,
    "last_used_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_api_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales_imports" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "file_name" TEXT NOT NULL,
    "row_count" INTEGER NOT NULL,
    "created_count" INTEGER NOT NULL,
    "duplicate_count" INTEGER NOT NULL,
    "error_count" INTEGER NOT NULL,
    "errors" JSONB NOT NULL DEFAULT '[]',
    "created_by_id" UUID,
    "undone_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_imports_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sales" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "import_id" UUID,
    "external_id" TEXT NOT NULL,
    "receipt_no" TEXT,
    "sold_at" TIMESTAMP(3) NOT NULL,
    "type" "SaleType" NOT NULL DEFAULT 'SALE',
    "status" "SaleStatus" NOT NULL DEFAULT 'COMPLETED',
    "total" INTEGER NOT NULL,
    "discount_total" INTEGER NOT NULL DEFAULT 0,
    "tax_total" INTEGER,
    "currency" TEXT NOT NULL DEFAULT 'TRY',
    "cancelled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "sales_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_items" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "sale_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT,
    "product_code" TEXT,
    "quantity" DECIMAL(12,3) NOT NULL,
    "unit_price" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,

    CONSTRAINT "sale_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sale_payments" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "sale_id" UUID NOT NULL,
    "method" "SalePaymentMethod" NOT NULL,
    "label" TEXT,
    "amount" INTEGER NOT NULL,

    CONSTRAINT "sale_payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "sales_sources_account_id_idx" ON "sales_sources"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_sources_account_id_id_key" ON "sales_sources"("account_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_api_keys_key_hash_key" ON "sales_api_keys"("key_hash");

-- CreateIndex
CREATE INDEX "sales_api_keys_account_id_idx" ON "sales_api_keys"("account_id");

-- CreateIndex
CREATE INDEX "sales_api_keys_source_id_idx" ON "sales_api_keys"("source_id");

-- CreateIndex
CREATE INDEX "sales_imports_account_id_idx" ON "sales_imports"("account_id");

-- CreateIndex
CREATE INDEX "sales_imports_source_id_created_at_idx" ON "sales_imports"("source_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "sales_imports_account_id_id_key" ON "sales_imports"("account_id", "id");

-- CreateIndex
CREATE INDEX "sales_account_id_idx" ON "sales"("account_id");

-- CreateIndex
CREATE INDEX "sales_branch_id_sold_at_idx" ON "sales"("branch_id", "sold_at");

-- CreateIndex
CREATE INDEX "sales_import_id_idx" ON "sales"("import_id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_account_id_id_key" ON "sales"("account_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "sales_account_id_source_id_external_id_key" ON "sales"("account_id", "source_id", "external_id");

-- CreateIndex
CREATE INDEX "sale_items_account_id_idx" ON "sale_items"("account_id");

-- CreateIndex
CREATE INDEX "sale_items_sale_id_idx" ON "sale_items"("sale_id");

-- CreateIndex
CREATE INDEX "sale_payments_account_id_idx" ON "sale_payments"("account_id");

-- CreateIndex
CREATE INDEX "sale_payments_sale_id_idx" ON "sale_payments"("sale_id");

-- AddForeignKey
ALTER TABLE "sales_sources" ADD CONSTRAINT "sales_sources_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_sources" ADD CONSTRAINT "sales_sources_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_sources" ADD CONSTRAINT "sales_sources_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_api_keys" ADD CONSTRAINT "sales_api_keys_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_api_keys" ADD CONSTRAINT "sales_api_keys_account_id_source_id_fkey" FOREIGN KEY ("account_id", "source_id") REFERENCES "sales_sources"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_api_keys" ADD CONSTRAINT "sales_api_keys_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_imports" ADD CONSTRAINT "sales_imports_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_imports" ADD CONSTRAINT "sales_imports_account_id_source_id_fkey" FOREIGN KEY ("account_id", "source_id") REFERENCES "sales_sources"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_account_id_source_id_fkey" FOREIGN KEY ("account_id", "source_id") REFERENCES "sales_sources"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_account_id_import_id_fkey" FOREIGN KEY ("account_id", "import_id") REFERENCES "sales_imports"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_account_id_sale_id_fkey" FOREIGN KEY ("account_id", "sale_id") REFERENCES "sales"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_payments" ADD CONSTRAINT "sale_payments_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_payments" ADD CONSTRAINT "sale_payments_account_id_sale_id_fkey" FOREIGN KEY ("account_id", "sale_id") REFERENCES "sales"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Hesap ayrımı (bkz. ilk migration).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['sales_sources', 'sales_api_keys', 'sales_imports', 'sales', 'sale_items', 'sale_payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id())', t);
  END LOOP;
END $$;

-- Kasa bağlantısı anahtarla gelir, oturum ve hesap seçimi yoktur. Anahtarın
-- özetinden hangi hesaba ve şubeye ait olduğunu yalnızca bu fonksiyon söyler;
-- uygulama gerisini o hesabın bağlamında (RLS altında) yapar.
CREATE FUNCTION sales_api_key_resolve(hash text)
  RETURNS TABLE (key_id uuid, account_id uuid, branch_id uuid, source_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT k."id", k."account_id", k."branch_id", k."source_id"
    FROM "sales_api_keys" k
    JOIN "sales_sources" s ON s."id" = k."source_id"
    WHERE k."key_hash" = hash AND k."revoked_at" IS NULL AND s."archived_at" IS NULL
  $$;
REVOKE ALL ON FUNCTION sales_api_key_resolve(text) FROM PUBLIC;

-- Yeni izinler mevcut rollere: sahip rolü her şeyi alır; şablondan gelen
-- yönetici rolleri, rapor izni gibi kendi kapsamlarında alır. Migration rolü
-- tablonun sahibidir ama süper kullanıcı olmayabilir: zorunlu RLS bu ekleme
-- için kısa süre kaldırılır.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, p.scope::"PermissionScope"
FROM "roles" r
JOIN (VALUES
  ('OWNER', 'SALES_VIEW', 'ACCOUNT'),
  ('OWNER', 'SALES_MANAGE', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'SALES_VIEW', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'SALES_MANAGE', 'BUSINESS'),
  ('BRANCH_MANAGER', 'SALES_VIEW', 'BRANCH')
) AS p(template, permission, scope)
  ON (p.template = 'OWNER' AND r."is_owner") OR (p.template <> 'OWNER' AND r."template_key" = p.template)
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
