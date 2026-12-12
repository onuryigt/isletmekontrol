-- 17. aşama: abonelik e-postaları (makbuz, ödeme alınamadı, deneme bitiyor,
-- erişim bitti, kart süresi doluyor) ve e-Arşiv/e-Fatura kayıtları.

-- CreateEnum
CREATE TYPE "InvoiceStatus" AS ENUM ('PENDING', 'ISSUED', 'FAILED', 'MANUAL');

-- CreateEnum
CREATE TYPE "InvoiceDocumentType" AS ENUM ('E_ARSIV', 'E_FATURA');

-- CreateEnum
CREATE TYPE "BillingNoticeKind" AS ENUM ('RECEIPT', 'PAYMENT_FAILED', 'TRIAL_ENDING', 'ACCESS_ENDED', 'CARD_EXPIRING');

-- AlterTable
ALTER TABLE "subscriptions" ADD COLUMN     "payment_method_expires_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "invoices" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "payment_id" UUID NOT NULL,
    "status" "InvoiceStatus" NOT NULL DEFAULT 'PENDING',
    "provider" TEXT NOT NULL,
    "ettn" UUID NOT NULL,
    "document_type" "InvoiceDocumentType",
    "number" TEXT,
    "issued_at" TIMESTAMP(3),
    "description" TEXT NOT NULL,
    "net_kurus" INTEGER NOT NULL,
    "tax_kurus" INTEGER NOT NULL,
    "total_kurus" INTEGER NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'TRY',
    "buyer" JSONB,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMP(3),
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "invoices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "billing_notices" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "kind" "BillingNoticeKind" NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "data" JSONB NOT NULL,
    "ignore_quiet_hours" BOOLEAN NOT NULL DEFAULT false,
    "release_at" TIMESTAMP(3) NOT NULL,
    "sent_at" TIMESTAMP(3),
    "recipient_count" INTEGER,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "billing_notices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "invoices_payment_id_key" ON "invoices"("payment_id");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_ettn_key" ON "invoices"("ettn");

-- CreateIndex
CREATE INDEX "invoices_account_id_created_at_idx" ON "invoices"("account_id", "created_at");

-- CreateIndex
CREATE INDEX "invoices_next_attempt_at_idx" ON "invoices"("next_attempt_at");

-- CreateIndex
CREATE INDEX "billing_notices_release_at_idx" ON "billing_notices"("release_at");

-- CreateIndex
CREATE UNIQUE INDEX "billing_notices_account_id_kind_dedupe_key_key" ON "billing_notices"("account_id", "kind", "dedupe_key");

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_payment_id_fkey" FOREIGN KEY ("payment_id") REFERENCES "payments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "billing_notices" ADD CONSTRAINT "billing_notices_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "invoices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "invoices" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "invoices" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "billing_notices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "billing_notices" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "billing_notices" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Abonelik işleri zamanlayıcısının baktığı hesaplar (yalnızca kimlikler; her
-- hesap sonra kendi bağlamında, satır düzeyi güvenlik altında işlenir):
--  - denemesi 3 gün içinde biten ya da son 3 günde biten,
--  - ücretli erişimi son 3 günde biten,
--  - kayıtlı kartının süresi 30 gün içinde dolan (ya da son 30 günde dolan),
--  - gönderilmeyi bekleyen e-postası ya da tekrar denenecek faturası olan.
CREATE FUNCTION billing_job_account_ids(now_at TIMESTAMP(3))
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT "id" FROM "accounts"
      WHERE "status" = 'TRIAL' AND "trial_denied_reason" IS NULL AND "deletion_scheduled_for" IS NULL
        AND "trial_ends_at" BETWEEN now_at - interval '3 days' AND now_at + interval '3 days'
    UNION
    SELECT "id" FROM "accounts"
      WHERE "status" = 'ACTIVE' AND "deletion_scheduled_for" IS NULL
        AND "access_ends_at" BETWEEN now_at - interval '3 days' AND now_at
    UNION
    SELECT "account_id" FROM "subscriptions"
      WHERE "cancel_at_period_end" = false AND "payment_method_expires_at" IS NOT NULL
        AND "payment_method_expires_at" BETWEEN now_at - interval '30 days' AND now_at + interval '30 days'
    UNION
    SELECT "account_id" FROM "billing_notices" WHERE "sent_at" IS NULL AND "release_at" <= now_at
    UNION
    SELECT "account_id" FROM "invoices"
      WHERE "status" IN ('PENDING', 'FAILED') AND "next_attempt_at" IS NOT NULL AND "next_attempt_at" <= now_at
  $$;
REVOKE ALL ON FUNCTION billing_job_account_ids(TIMESTAMP(3)) FROM PUBLIC;
