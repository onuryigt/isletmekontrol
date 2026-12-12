-- 27. aşama: isteğe bağlı modüller. Satış ve kasa artık bir modül ve yeni
-- hesapta kapalı gelir.

-- CreateTable
CREATE TABLE "account_modules" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "module" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "account_modules_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "account_modules_module_check" CHECK ("module" ~ '^[A-Z][A-Z_]{1,39}$')
);
CREATE UNIQUE INDEX "account_modules_account_id_module_key" ON "account_modules"("account_id", "module");
ALTER TABLE "account_modules" ADD CONSTRAINT "account_modules_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Bu aşamadan önce satış kullanmış hesaplar (satış kaynağı ya da satışı
-- olan) satışlarını görmeye devam etsin: modül onlarda açık başlar.
-- Satış kullanmamış eski hesaplarda kayıt yok, yani kapalı (yeni hesap gibi).
INSERT INTO "account_modules" ("id", "account_id", "module", "enabled", "updated_at")
SELECT gen_random_uuid(), a."id", 'SALES', true, CURRENT_TIMESTAMP
FROM "accounts" a
WHERE EXISTS (SELECT 1 FROM "sales_sources" s WHERE s."account_id" = a."id")
   OR EXISTS (SELECT 1 FROM "sales" s WHERE s."account_id" = a."id");

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "account_modules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "account_modules" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "account_modules" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
