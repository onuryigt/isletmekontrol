-- 19. aşama: SMS ile telefon doğrulaması.

-- AlterTable: telefonun doğrulandığı an. Bu aşamadan önce kaydedilen
-- telefonlar doğrulanmamış sayılır (kod gönderilmeden yazıldılar).
ALTER TABLE "users" ADD COLUMN "phone_verified_at" TIMESTAMP(3);

-- CreateEnum
CREATE TYPE "PhoneCodePurpose" AS ENUM ('SIGNUP', 'NEW_ACCOUNT', 'CHANGE');

-- CreateTable: kişiye/numaraya ait, hesaplar arası (email_verifications gibi RLS dışında).
CREATE TABLE "phone_verifications" (
    "id" UUID NOT NULL,
    "purpose" "PhoneCodePurpose" NOT NULL,
    "phone_hash" TEXT NOT NULL,
    "user_id" UUID,
    "code_hash" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "verified_at" TIMESTAMP(3),
    "used_at" TIMESTAMP(3),
    "ip_hash" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "phone_verifications_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "phone_verifications_phone_hash_created_at_idx" ON "phone_verifications"("phone_hash", "created_at");
CREATE INDEX "phone_verifications_ip_hash_created_at_idx" ON "phone_verifications"("ip_hash", "created_at");
CREATE INDEX "phone_verifications_created_at_idx" ON "phone_verifications"("created_at");
ALTER TABLE "phone_verifications" ADD CONSTRAINT "phone_verifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
