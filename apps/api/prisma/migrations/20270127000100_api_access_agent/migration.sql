-- 52. aşama: yerel kasa ajanı, bağlantı olay günlüğü, kaynak duraklatma ve
-- ikinci eşik, veri API'si (API_ACCESS modülü): anahtar, günlük kullanım, istek kaydı.

-- CreateEnum
CREATE TYPE "SalesSourceEventKind" AS ENUM ('PUSH', 'PRICE_CHANGES', 'Z_REPORTS', 'ROWS', 'PULL', 'HEARTBEAT', 'API_WRITE');

-- CreateEnum
CREATE TYPE "SalesSourceEventOutcome" AS ENUM ('ACCEPTED', 'REJECTED', 'DRY_RUN');

-- CreateEnum
CREATE TYPE "ApiKeyScope" AS ENUM ('READ', 'READ_WRITE');

-- AlterTable
ALTER TABLE "sales_sources" ADD COLUMN "paused_at" TIMESTAMP(3),
ADD COLUMN "pause_reason" TEXT,
ADD COLUMN "down_after_minutes" INTEGER,
ADD COLUMN "down_notified_at" TIMESTAMP(3);

-- Çekme bağlantısının eski "durduruldu" işareti yeni alana taşınır (ikisi birlikte tutulur).
UPDATE "sales_sources" SET "paused_at" = CURRENT_TIMESTAMP
WHERE "kind" = 'PULL' AND "sync_state" IS NOT NULL AND ("sync_state"->>'paused') = 'true';

-- CreateTable
CREATE TABLE "sales_source_events" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "branch_id" UUID,
    "key_id" UUID,
    "key_prefix" TEXT,
    "agent_id" UUID,
    "kind" "SalesSourceEventKind" NOT NULL,
    "outcome" "SalesSourceEventOutcome" NOT NULL,
    "row_count" INTEGER NOT NULL DEFAULT 0,
    "created_count" INTEGER NOT NULL DEFAULT 0,
    "updated_count" INTEGER NOT NULL DEFAULT 0,
    "error_code" TEXT,
    "message" TEXT,
    "http_status" INTEGER,
    "duration_ms" INTEGER,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sales_source_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pos_agents" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "source_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "key_id" UUID NOT NULL,
    "instance_id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "version" TEXT,
    "hostname" TEXT,
    "platform" TEXT,
    "adapter" TEXT,
    "last_heartbeat_at" TIMESTAMP(3),
    "last_read_at" TIMESTAMP(3),
    "last_sent_at" TIMESTAMP(3),
    "queue_length" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "details" JSONB,
    "down_notified_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "pos_agents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "api_keys" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "note" TEXT,
    "prefix" TEXT NOT NULL,
    "key_hash" TEXT NOT NULL,
    "scope" "ApiKeyScope" NOT NULL DEFAULT 'READ',
    "branch_ids" UUID[],
    "expires_at" TIMESTAMP(3),
    "last_used_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),
    "revoked_by_id" UUID,
    "archived_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "created_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "api_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "api_usage_daily" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "key_id" UUID NOT NULL,
    "day" DATE NOT NULL,
    "requests" INTEGER NOT NULL DEFAULT 0,
    "rejected" INTEGER NOT NULL DEFAULT 0,
    "writes" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "api_usage_daily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "api_request_logs" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "key_id" UUID NOT NULL,
    "method" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "status" INTEGER NOT NULL,
    "duration_ms" INTEGER NOT NULL,
    "reason" TEXT,
    "is_write" BOOLEAN NOT NULL DEFAULT false,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "api_request_logs_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "sales_source_events_account_id_created_at_idx" ON "sales_source_events"("account_id", "created_at");
CREATE INDEX "sales_source_events_source_id_created_at_idx" ON "sales_source_events"("source_id", "created_at");
CREATE INDEX "pos_agents_account_id_idx" ON "pos_agents"("account_id");
CREATE INDEX "pos_agents_source_id_idx" ON "pos_agents"("source_id");
CREATE UNIQUE INDEX "pos_agents_key_id_instance_id_key" ON "pos_agents"("key_id", "instance_id");
CREATE UNIQUE INDEX "api_keys_key_hash_key" ON "api_keys"("key_hash");
CREATE INDEX "api_keys_account_id_idx" ON "api_keys"("account_id");
CREATE UNIQUE INDEX "api_keys_account_id_id_key" ON "api_keys"("account_id", "id");
CREATE INDEX "api_usage_daily_account_id_idx" ON "api_usage_daily"("account_id");
CREATE UNIQUE INDEX "api_usage_daily_key_id_day_key" ON "api_usage_daily"("key_id", "day");
CREATE INDEX "api_request_logs_account_id_created_at_idx" ON "api_request_logs"("account_id", "created_at");
CREATE INDEX "api_request_logs_key_id_created_at_idx" ON "api_request_logs"("key_id", "created_at");

ALTER TABLE "sales_source_events" ADD CONSTRAINT "sales_source_events_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "sales_source_events" ADD CONSTRAINT "sales_source_events_account_id_source_id_fkey" FOREIGN KEY ("account_id", "source_id") REFERENCES "sales_sources"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pos_agents" ADD CONSTRAINT "pos_agents_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pos_agents" ADD CONSTRAINT "pos_agents_account_id_source_id_fkey" FOREIGN KEY ("account_id", "source_id") REFERENCES "sales_sources"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "pos_agents" ADD CONSTRAINT "pos_agents_key_id_fkey" FOREIGN KEY ("key_id") REFERENCES "sales_api_keys"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "api_usage_daily" ADD CONSTRAINT "api_usage_daily_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "api_usage_daily" ADD CONSTRAINT "api_usage_daily_account_id_key_id_fkey" FOREIGN KEY ("account_id", "key_id") REFERENCES "api_keys"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "api_request_logs" ADD CONSTRAINT "api_request_logs_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "api_request_logs" ADD CONSTRAINT "api_request_logs_account_id_key_id_fkey" FOREIGN KEY ("account_id", "key_id") REFERENCES "api_keys"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "sales_source_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "sales_source_events" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "sales_source_events"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "pos_agents" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "pos_agents" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "pos_agents"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "api_keys" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "api_keys" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "api_keys"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "api_usage_daily" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "api_usage_daily" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "api_usage_daily"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "api_request_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "api_request_logs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "api_request_logs"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Kasa anahtarı iptal edilmiş ya da kaynağı kapatılmış olsa da hangi hesaba
-- ait olduğunu söyler: ret, kaynağın olay günlüğüne nedeniyle yazılabilsin.
-- (sales_api_key_resolve yalnızca geçerli anahtarı döner; o değişmedi.)
CREATE FUNCTION sales_api_key_lookup(hash text)
  RETURNS TABLE (key_id uuid, account_id uuid, branch_id uuid, source_id uuid, prefix text, revoked_at timestamp, source_archived_at timestamp, paused_at timestamp)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT k."id", k."account_id", k."branch_id", k."source_id", k."prefix", k."revoked_at", s."archived_at", s."paused_at"
    FROM "sales_api_keys" k
    JOIN "sales_sources" s ON s."id" = k."source_id"
    WHERE k."key_hash" = hash
  $$;
REVOKE ALL ON FUNCTION sales_api_key_lookup(text) FROM PUBLIC;

-- Veri API'si anahtarı: oturum ve hesap seçimi yoktur; özetten hesabı yalnızca
-- bu fonksiyon söyler. İptal ve süre durumu da döner (ret nedeni kaydı için).
CREATE FUNCTION api_key_resolve(hash text)
  RETURNS TABLE (key_id uuid, account_id uuid, scope text, branch_ids uuid[], prefix text, expires_at timestamp, revoked_at timestamp)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT k."id", k."account_id", k."scope"::text, k."branch_ids", k."prefix", k."expires_at", k."revoked_at"
    FROM "api_keys" k
    WHERE k."key_hash" = hash
  $$;
REVOKE ALL ON FUNCTION api_key_resolve(text) FROM PUBLIC;

-- İstek ve olay kayıtlarının satır ayrıntısı 90 gün tutulur (günlük sayaçlar kalır).
CREATE FUNCTION api_logs_prune(before timestamp)
  RETURNS integer
  LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public AS
  $$
  DECLARE n integer := 0; m integer := 0;
  BEGIN
    DELETE FROM "api_request_logs" WHERE "created_at" < before;
    GET DIAGNOSTICS n = ROW_COUNT;
    DELETE FROM "sales_source_events" WHERE "created_at" < before;
    GET DIAGNOSTICS m = ROW_COUNT;
    RETURN n + m;
  END
  $$;
REVOKE ALL ON FUNCTION api_logs_prune(timestamp) FROM PUBLIC;

-- Kasa merkezi zamanlayıcısı ikinci eşiği ve yerel ajanları da kontrol eder.
CREATE OR REPLACE FUNCTION pos_hub_account_ids() RETURNS SETOF uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT DISTINCT s.account_id FROM sales_sources s
  WHERE s.archived_at IS NULL
    AND (s.kind::text = 'PULL' OR s.stale_after_minutes IS NOT NULL OR s.down_after_minutes IS NOT NULL)
  UNION
  SELECT DISTINCT z.account_id FROM pos_day_closes z
  WHERE z.notified_at IS NULL AND z.created_at > now() - interval '3 days'
  UNION
  SELECT DISTINCT a.account_id FROM pos_agents a
  WHERE a.down_notified_at IS NULL AND a.last_heartbeat_at IS NOT NULL
$$;
REVOKE ALL ON FUNCTION pos_hub_account_ids() FROM PUBLIC;

-- Yeni izin mevcut hesap sahibi rollerine. Modül (API_ACCESS) yeni ve eski
-- bütün hesaplarda kapalı başlar.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", 'API_MANAGE', 'ACCOUNT'::"PermissionScope"
FROM "roles" r
WHERE r."is_owner"
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
