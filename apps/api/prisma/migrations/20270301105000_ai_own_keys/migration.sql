-- Müşterinin kendi yapay zekâ anahtarı (Kardo üstünlük turu, ai ekibi).
-- Anahtar yalnız mühürlü (AES-256-GCM) durur; ekranda son 4 karakteri görünür.
-- Hesap başına sağlayıcı başına bir anahtar, en çok bir etkin anahtar.
CREATE TABLE "ai_own_keys" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "provider" VARCHAR(16) NOT NULL,
    "sealed" TEXT NOT NULL,
    "hint" VARCHAR(16) NOT NULL,
    "model" VARCHAR(128) NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "status" VARCHAR(24) NOT NULL DEFAULT 'UNTESTED',
    "checked_at" TIMESTAMP(3),
    "last_used_at" TIMESTAMP(3),
    "request_count" INTEGER NOT NULL DEFAULT 0,
    "error_count" INTEGER NOT NULL DEFAULT 0,
    "input_units" BIGINT NOT NULL DEFAULT 0,
    "output_units" BIGINT NOT NULL DEFAULT 0,
    "last_error_code" VARCHAR(32),
    "last_error_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_own_keys_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ai_own_keys_provider_check" CHECK ("provider" IN ('claude', 'openai', 'xai', 'gemini')),
    CONSTRAINT "ai_own_keys_status_check" CHECK ("status" IN ('UNTESTED', 'OK', 'INVALID_KEY', 'MODEL_NOT_FOUND', 'RATE_LIMITED', 'PROVIDER_ERROR', 'UNREACHABLE')),
    CONSTRAINT "ai_own_keys_counts_check" CHECK ("request_count" >= 0 AND "error_count" >= 0 AND "input_units" >= 0 AND "output_units" >= 0),
    CONSTRAINT "ai_own_keys_model_check" CHECK ("model" ~ '^[a-zA-Z0-9][a-zA-Z0-9_.:-]*$')
);

CREATE UNIQUE INDEX "ai_own_keys_account_id_provider_key" ON "ai_own_keys"("account_id", "provider");
CREATE UNIQUE INDEX "ai_own_keys_one_active" ON "ai_own_keys"("account_id") WHERE "active";

ALTER TABLE "ai_own_keys" ADD CONSTRAINT "ai_own_keys_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ai_own_keys" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_own_keys" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ai_own_keys" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
