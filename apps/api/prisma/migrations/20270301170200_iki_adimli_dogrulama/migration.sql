-- u-merkez G10: panel kullanıcıları için iki adımlı doğrulama (TOTP, RFC 6238).
-- Anahtar AES-256-GCM ile şifreli saklanır (platform yöneticisi 2FA'sıyla aynı düzen).
ALTER TABLE "users" ADD COLUMN "totp_secret" TEXT;
ALTER TABLE "users" ADD COLUMN "totp_pending_secret" TEXT;
ALTER TABLE "users" ADD COLUMN "totp_enabled_at" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN "totp_last_step" BIGINT;
-- Yedek kodlar: yalnız SHA-256 özetleri ({ h, usedAt }); kodun kendisi bir kez gösterilir.
ALTER TABLE "users" ADD COLUMN "totp_backup_codes" JSONB;
ALTER TABLE "users" ADD CONSTRAINT "users_totp_enabled_check" CHECK ("totp_enabled_at" IS NULL OR "totp_secret" IS NOT NULL);

-- Hesap sahibi rol bazında iki adımlı doğrulamayı zorunlu kılabilir.
ALTER TABLE "roles" ADD COLUMN "require_two_factor" BOOLEAN NOT NULL DEFAULT false;

-- "Bu cihazı hatırla": girişte ikinci adım bu cihazda 30 gün sorulmaz. Jetonun yalnız özeti saklanır.
CREATE TABLE "user_trusted_devices" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "label" TEXT,
    "ip" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "last_used_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "user_trusted_devices_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "user_trusted_devices_token_hash_key" ON "user_trusted_devices"("token_hash");
CREATE INDEX "user_trusted_devices_user_id_idx" ON "user_trusted_devices"("user_id");
ALTER TABLE "user_trusted_devices" ADD CONSTRAINT "user_trusted_devices_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "user_trusted_devices" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "user_trusted_devices" FORCE ROW LEVEL SECURITY;
CREATE POLICY own_user ON "user_trusted_devices" USING ("user_id" = app_current_user_id()) WITH CHECK ("user_id" = app_current_user_id());
