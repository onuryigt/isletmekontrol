-- 4. aşama: abonelik, fatura bilgileri, ödemeler, yasal metin onayları.

-- CreateEnum
CREATE TYPE "BillingPeriod" AS ENUM ('MONTHLY', 'YEARLY');

-- CreateEnum
CREATE TYPE "SubscriptionStatus" AS ENUM ('ACTIVE', 'PAST_DUE', 'CANCELED');

-- CreateEnum
CREATE TYPE "BillingPartyType" AS ENUM ('INDIVIDUAL', 'CORPORATE');

-- CreateEnum
CREATE TYPE "PaymentKind" AS ENUM ('NEW', 'RENEWAL', 'UPGRADE');

-- CreateEnum
CREATE TYPE "PaymentStatus" AS ENUM ('PENDING', 'SUCCEEDED', 'FAILED');

-- CreateEnum
CREATE TYPE "LegalDocument" AS ENUM ('TERMS', 'PRIVACY_NOTICE');

-- AlterTable
ALTER TABLE "accounts" ADD COLUMN     "access_ends_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "subscriptions" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "status" "SubscriptionStatus" NOT NULL DEFAULT 'ACTIVE',
    "period" "BillingPeriod" NOT NULL,
    "branch_limit" INTEGER NOT NULL,
    "next_branch_limit" INTEGER,
    "next_period" "BillingPeriod",
    "current_period_start" TIMESTAMP(3) NOT NULL,
    "current_period_end" TIMESTAMP(3) NOT NULL,
    "cancel_at_period_end" BOOLEAN NOT NULL DEFAULT false,
    "canceled_at" TIMESTAMP(3),
    "last_renewal_attempt_at" TIMESTAMP(3),
    "provider" TEXT NOT NULL,
    "payment_method_ref" TEXT,
    "payment_method_label" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "subscriptions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_profiles" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "party_type" "BillingPartyType" NOT NULL,
    "name" TEXT NOT NULL,
    "tax_id" TEXT NOT NULL,
    "tax_office" TEXT,
    "address" TEXT NOT NULL,
    "district" TEXT,
    "city" TEXT NOT NULL,
    "postal_code" TEXT,
    "email" TEXT NOT NULL,
    "phone" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "billing_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "payments" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "kind" "PaymentKind" NOT NULL,
    "status" "PaymentStatus" NOT NULL,
    "provider" TEXT NOT NULL,
    "provider_ref" TEXT NOT NULL,
    "period" "BillingPeriod" NOT NULL,
    "branch_count" INTEGER NOT NULL,
    "net_kurus" INTEGER NOT NULL,
    "tax_kurus" INTEGER NOT NULL,
    "total_kurus" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TRY',
    "period_start" TIMESTAMP(3) NOT NULL,
    "period_end" TIMESTAMP(3) NOT NULL,
    "failure_reason" TEXT,
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "legal_acceptances" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "document" "LegalDocument" NOT NULL,
    "version" TEXT NOT NULL,
    "accepted_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "ip" TEXT,

    CONSTRAINT "legal_acceptances_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "subscriptions_account_id_key" ON "subscriptions"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "billing_profiles_account_id_key" ON "billing_profiles"("account_id");

-- CreateIndex
CREATE INDEX "payments_account_id_created_at_idx" ON "payments"("account_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "payments_provider_provider_ref_key" ON "payments"("provider", "provider_ref");

-- CreateIndex
CREATE INDEX "legal_acceptances_user_id_idx" ON "legal_acceptances"("user_id");

-- AddForeignKey
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_profiles" ADD CONSTRAINT "billing_profiles_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "legal_acceptances" ADD CONSTRAINT "legal_acceptances_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;



-- Tutarlılık kuralları.
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_branch_limit_positive" CHECK ("branch_limit" >= 1);
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_next_branch_limit_positive"
  CHECK ("next_branch_limit" IS NULL OR "next_branch_limit" >= 1);
ALTER TABLE "subscriptions" ADD CONSTRAINT "subscriptions_period_order"
  CHECK ("current_period_end" > "current_period_start");
ALTER TABLE "payments" ADD CONSTRAINT "payments_amounts"
  CHECK ("net_kurus" >= 0 AND "tax_kurus" >= 0 AND "total_kurus" = "net_kurus" + "tax_kurus");

-- Hesap ayrımı (bkz. ilk migration). legal_acceptances kişiye aittir (users gibi), RLS dışında.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['subscriptions', 'billing_profiles', 'payments'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id())',
      t
    );
  END LOOP;
END $$;

-- Yenileme zamanlayıcısı için: yenileme zamanı gelmiş aboneliklerin YALNIZCA
-- hesap kimliklerini verir. Uygulama her hesabı sonra kendi hesap bağlamında,
-- satır düzeyi güvenlik altında işler. Fonksiyon tablo sahibinin yetkisiyle
-- çalışır; göçleri çalıştıran rol süper kullanıcı (ya da BYPASSRLS) olmalı.
CREATE FUNCTION billing_due_account_ids(due_before timestamp, retry_before timestamp)
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT "account_id" FROM "subscriptions"
    WHERE "cancel_at_period_end" = false
      AND "current_period_end" <= due_before
      AND ("last_renewal_attempt_at" IS NULL OR "last_renewal_attempt_at" <= retry_before)
  $$;
REVOKE ALL ON FUNCTION billing_due_account_ids(timestamp, timestamp) FROM PUBLIC;

-- Abonelik yalnızca hesap sahibine ait; ayrı bir izin olarak verilmez.
DELETE FROM "role_permissions" WHERE "permission" = 'BILLING_MANAGE';
