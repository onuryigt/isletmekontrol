-- Ücretsiz deneme sınırı: telefon, vergi numarası ve kullanıcı başına bir deneme.
-- CreateEnum
CREATE TYPE "TrialClaimKind" AS ENUM ('PHONE', 'TAX_ID', 'USER');

-- CreateEnum
CREATE TYPE "TrialDeniedReason" AS ENUM ('PHONE_USED', 'TAX_ID_USED', 'USER_USED');

-- AlterTable
ALTER TABLE "accounts" ADD COLUMN     "trial_denied_reason" "TrialDeniedReason";

-- CreateTable
CREATE TABLE "trial_claims" (
    "id" UUID NOT NULL,
    "kind" "TrialClaimKind" NOT NULL,
    "value_hash" TEXT NOT NULL,
    "account_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "trial_claims_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "trial_claims_kind_value_hash_key" ON "trial_claims"("kind", "value_hash");


-- trial_claims kişiye/numaraya aittir ve hesaplar arası bakılır (users gibi),
-- bu yüzden satır düzeyi güvenlik dışında. Uygulama rolü yetkisini
-- scripts/apply-app-role.js ile alır.
