-- 28. aşama: dönen QR ile giriş-çıkış ve şube kioskları.
-- CreateEnum
CREATE TYPE "AttendanceMethod" AS ENUM ('APP', 'QR');

-- AlterTable
ALTER TABLE "attendance_records" ADD COLUMN     "clock_in_kiosk_id" UUID,
ADD COLUMN     "clock_in_method" "AttendanceMethod" NOT NULL DEFAULT 'APP',
ADD COLUMN     "clock_out_kiosk_id" UUID,
ADD COLUMN     "clock_out_method" "AttendanceMethod";

-- Eski çıkışlar uygulamadan yapılmıştı.
UPDATE "attendance_records" SET "clock_out_method" = 'APP' WHERE "clock_out_at" IS NOT NULL AND "source" = 'SELF';

-- CreateTable
CREATE TABLE "kiosk_devices" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "token_prefix" TEXT,
    "token_hash" TEXT,
    "pairing_code_hash" TEXT,
    "pairing_expires_at" TIMESTAMP(3),
    "paired_at" TIMESTAMP(3),
    "last_seen_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "revoked_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "kiosk_devices_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "kiosk_devices_token_hash_key" ON "kiosk_devices"("token_hash");

-- CreateIndex
CREATE UNIQUE INDEX "kiosk_devices_pairing_code_hash_key" ON "kiosk_devices"("pairing_code_hash");

-- CreateIndex
CREATE INDEX "kiosk_devices_account_id_idx" ON "kiosk_devices"("account_id");

-- CreateIndex
CREATE INDEX "kiosk_devices_branch_id_idx" ON "kiosk_devices"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "kiosk_devices_account_id_id_key" ON "kiosk_devices"("account_id", "id");

-- AddForeignKey
ALTER TABLE "kiosk_devices" ADD CONSTRAINT "kiosk_devices_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "kiosk_devices" ADD CONSTRAINT "kiosk_devices_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "kiosk_devices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "kiosk_devices" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "kiosk_devices"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Kiosk cihazı oturumsuz çalışır: eşleştirme kodunun ya da cihaz anahtarının
-- özetinden hangi hesaba ve şubeye ait olduğunu yalnızca bu iki dar
-- fonksiyon söyler; uygulama gerisini o hesabın bağlamında (RLS altında) yapar.
CREATE FUNCTION kiosk_pairing_resolve(hash text)
  RETURNS TABLE (device_id uuid, account_id uuid, branch_id uuid, expires_at timestamp)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    -- Süre denetimi uygulamada (zamanlar UTC saklanır, oturum saat dilimine bağlı kalmasın).
    SELECT d."id", d."account_id", d."branch_id", d."pairing_expires_at"
    FROM "kiosk_devices" d
    WHERE d."pairing_code_hash" = hash AND d."revoked_at" IS NULL
  $$;
REVOKE ALL ON FUNCTION kiosk_pairing_resolve(text) FROM PUBLIC;

CREATE FUNCTION kiosk_device_resolve(hash text)
  RETURNS TABLE (device_id uuid, account_id uuid, branch_id uuid)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT d."id", d."account_id", d."branch_id"
    FROM "kiosk_devices" d
    WHERE d."token_hash" = hash AND d."revoked_at" IS NULL
  $$;
REVOKE ALL ON FUNCTION kiosk_device_resolve(text) FROM PUBLIC;
