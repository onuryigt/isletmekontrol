-- 12. aşama: e-posta doğrulama ve ilk kurulum sihirbazı.

-- AlterTable: doğrulama anı. Bu aşamadan önce açılmış kullanıcılar doğrulanmış
-- sayılır (doğrulama yokken kayıt oldular; yeni kurala takılmasınlar).
ALTER TABLE "users" ADD COLUMN "email_verified_at" TIMESTAMP(3);
UPDATE "users" SET "email_verified_at" = "created_at";

-- CreateTable: kişiye ait, hesaplar arası (parola sıfırlama jetonları gibi RLS dışında).
CREATE TABLE "email_verifications" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "email" TEXT NOT NULL,
    "secret_hash" TEXT NOT NULL,
    "code_hash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "email_verifications_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "email_verifications_user_id_created_at_idx" ON "email_verifications"("user_id", "created_at");
ALTER TABLE "email_verifications" ADD CONSTRAINT "email_verifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- CreateTable: kurulum sihirbazı ilerlemesi.
CREATE TABLE "account_onboarding" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "completed" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "skipped" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "sales_method" TEXT,
    "dismissed_at" TIMESTAMP(3),
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "account_onboarding_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "account_onboarding_sales_method_check" CHECK ("sales_method" IS NULL OR "sales_method" IN ('FILE', 'API', 'LATER'))
);
CREATE UNIQUE INDEX "account_onboarding_account_id_key" ON "account_onboarding"("account_id");
ALTER TABLE "account_onboarding" ADD CONSTRAINT "account_onboarding_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "account_onboarding" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "account_onboarding" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "account_onboarding" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
