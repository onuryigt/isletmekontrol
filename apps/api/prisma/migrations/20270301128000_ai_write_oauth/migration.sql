-- Yapay zekâ ikinci tur (ai2): dış asistana onaylı yazma, OAuth bağlantısı,
-- görev başına model sırası ve asistan mesajı puanlama.

-- 1) Bağlantı başına yazma anahtarı ve OAuth ile kurulan bağlantının bilgisi.
ALTER TABLE "ai_connections"
    ADD COLUMN "write_enabled" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "client_kind" VARCHAR(16) NOT NULL DEFAULT 'TOKEN',
    ADD COLUMN "oauth_client_name" VARCHAR(120),
    ADD COLUMN "oauth_redirect_host" VARCHAR(255),
    ADD COLUMN "oauth_pending" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "ai_connections" ADD CONSTRAINT "ai_connections_client_kind_check" CHECK ("client_kind" IN ('TOKEN', 'OAUTH'));

-- 2) Görev başına model sırası: { "assistant": [...], "invoice": [...], "menuImport": [...] }.
ALTER TABLE "ai_settings" ADD COLUMN "task_model_order" JSONB NOT NULL DEFAULT '{}';

-- 3) Kendi anahtarda görev başına model: { "invoice": "model-adi" }.
ALTER TABLE "ai_own_keys" ADD COLUMN "task_models" JSONB NOT NULL DEFAULT '{}';

-- 4) Asistan yanıtının puanı: 1 (işe yaradı) ya da -1 (yaramadı) ve kısa not.
ALTER TABLE "ai_messages"
    ADD COLUMN "rating" SMALLINT,
    ADD COLUMN "rating_note" VARCHAR(300),
    ADD COLUMN "rated_at" TIMESTAMP(3);
ALTER TABLE "ai_messages" ADD CONSTRAINT "ai_messages_rating_check" CHECK ("rating" IS NULL OR "rating" IN (-1, 1));

-- 5) Yapay zekâ yazma işlemleri günlüğü. Her yazma (taslak ya da onay bekleyen öneri)
--    burada durur; panelden onaylanır, reddedilir ya da geri alınır.
CREATE TABLE "ai_write_actions" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "connection_id" UUID,
    "membership_id" UUID NOT NULL,
    "source" VARCHAR(16) NOT NULL,
    "tool" VARCHAR(64) NOT NULL,
    "kind" VARCHAR(24) NOT NULL,
    "status" VARCHAR(16) NOT NULL,
    "summary" VARCHAR(500) NOT NULL,
    "payload" JSONB NOT NULL,
    "before" JSONB,
    "entity_type" VARCHAR(32),
    "entity_id" UUID,
    "error" VARCHAR(300),
    "decided_by_id" UUID,
    "decided_at" TIMESTAMP(3),
    "undone_by_id" UUID,
    "undone_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_write_actions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ai_write_actions_source_check" CHECK ("source" IN ('MCP', 'ASSISTANT')),
    CONSTRAINT "ai_write_actions_kind_check" CHECK ("kind" IN ('INVOICE_DRAFT', 'COLLECTION_DRAFT', 'PARTY_CREATE', 'PARTY_UPDATE', 'SHIFT_DRAFT')),
    CONSTRAINT "ai_write_actions_status_check" CHECK ("status" IN ('PENDING', 'APPLIED', 'REJECTED', 'UNDONE', 'FAILED'))
);

CREATE INDEX "ai_write_actions_account_id_created_at_idx" ON "ai_write_actions"("account_id", "created_at");
CREATE INDEX "ai_write_actions_account_id_status_idx" ON "ai_write_actions"("account_id", "status");
CREATE INDEX "ai_write_actions_connection_id_created_at_idx" ON "ai_write_actions"("connection_id", "created_at");

ALTER TABLE "ai_write_actions" ADD CONSTRAINT "ai_write_actions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_write_actions" ADD CONSTRAINT "ai_write_actions_connection_fkey" FOREIGN KEY ("account_id", "connection_id") REFERENCES "ai_connections"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "ai_write_actions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_write_actions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ai_write_actions" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
