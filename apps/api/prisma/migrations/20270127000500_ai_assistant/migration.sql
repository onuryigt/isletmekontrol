-- 56. aşama: yapay zekâ asistanı (AI modülü), kredi defteri, dış asistan bağlantısı (MCP),
-- kişi ve rol düzeyinde planlama sınırları, vardiya önerisi uygulama kaydı.

-- CreateEnum
CREATE TYPE "AiCreditKind" AS ENUM ('MONTHLY_GRANT', 'USAGE', 'ADJUSTMENT', 'EXPIRY');

-- CreateEnum
CREATE TYPE "AiFeature" AS ENUM ('ASSISTANT', 'DOCUMENT', 'SHIFT_EXPLAIN', 'INVOICE_READ');

-- CreateEnum
CREATE TYPE "AiMessageRole" AS ENUM ('USER', 'ASSISTANT');

-- CreateEnum
CREATE TYPE "WorkMode" AS ENUM ('FULL_TIME', 'PART_TIME', 'ON_CALL');

-- CreateEnum
CREATE TYPE "ShiftSuggestionStatus" AS ENUM ('APPLIED', 'UNDONE');

-- CreateTable
CREATE TABLE "ai_settings" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "model_order" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "assistant_enabled" BOOLEAN NOT NULL DEFAULT true,
    "free_text_enabled" BOOLEAN NOT NULL DEFAULT true,
    "document_enabled" BOOLEAN NOT NULL DEFAULT true,
    "shift_explain_enabled" BOOLEAN NOT NULL DEFAULT true,
    "invoice_read_enabled" BOOLEAN NOT NULL DEFAULT true,
    "connections_enabled" BOOLEAN NOT NULL DEFAULT true,
    "per_user_monthly_limit" INTEGER,
    "warn_percent" INTEGER NOT NULL DEFAULT 20,
    "warned_period" TEXT,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_credit_entries" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "kind" "AiCreditKind" NOT NULL,
    "amount" INTEGER NOT NULL,
    "period" TEXT NOT NULL,
    "feature" "AiFeature",
    "membership_id" UUID,
    "conversation_id" UUID,
    "model" TEXT,
    "note" TEXT,
    "unique_key" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_credit_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_conversations" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "model" TEXT,
    "message_count" INTEGER NOT NULL DEFAULT 0,
    "credits_used" INTEGER NOT NULL DEFAULT 0,
    "last_message_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_conversations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_messages" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "conversation_id" UUID NOT NULL,
    "role" "AiMessageRole" NOT NULL,
    "content" TEXT NOT NULL,
    "sources" JSONB NOT NULL DEFAULT '[]',
    "data" JSONB,
    "intent" TEXT,
    "model" TEXT,
    "credits" INTEGER NOT NULL DEFAULT 0,
    "attachment_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_messages_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_connections" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "prefix" TEXT NOT NULL,
    "token_hash" TEXT NOT NULL,
    "categories" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "expires_at" TIMESTAMP(3) NOT NULL,
    "last_used_at" TIMESTAMP(3),
    "last_tool" TEXT,
    "call_count" INTEGER NOT NULL DEFAULT 0,
    "revoked_at" TIMESTAMP(3),
    "revoked_by_id" UUID,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_connections_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_connection_calls" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "connection_id" UUID NOT NULL,
    "method" TEXT NOT NULL,
    "tool" TEXT,
    "ok" BOOLEAN NOT NULL,
    "error" TEXT,
    "duration_ms" INTEGER NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_connection_calls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "planning_limits" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID,
    "role_id" UUID,
    "work_mode" "WorkMode",
    "weekly_target_minutes" INTEGER,
    "weekly_max_minutes" INTEGER,
    "daily_max_minutes" INTEGER,
    "min_rest_hours" INTEGER,
    "max_consecutive_days" INTEGER,
    "work_days" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "station_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "note" TEXT,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "planning_limits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shift_suggestion_runs" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "week_start" DATE NOT NULL,
    "status" "ShiftSuggestionStatus" NOT NULL DEFAULT 'APPLIED',
    "shift_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "summary" JSONB NOT NULL DEFAULT '{}',
    "created_by_id" UUID NOT NULL,
    "undone_at" TIMESTAMP(3),
    "undone_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "shift_suggestion_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ai_settings_account_id_key" ON "ai_settings"("account_id");

-- CreateIndex
CREATE INDEX "ai_credit_entries_account_id_created_at_idx" ON "ai_credit_entries"("account_id", "created_at");

-- CreateIndex
CREATE INDEX "ai_credit_entries_account_id_period_idx" ON "ai_credit_entries"("account_id", "period");

-- CreateIndex
CREATE UNIQUE INDEX "ai_credit_entries_account_id_unique_key_key" ON "ai_credit_entries"("account_id", "unique_key");

-- CreateIndex
CREATE INDEX "ai_conversations_account_id_idx" ON "ai_conversations"("account_id");

-- CreateIndex
CREATE INDEX "ai_conversations_membership_id_last_message_at_idx" ON "ai_conversations"("membership_id", "last_message_at");

-- CreateIndex
CREATE UNIQUE INDEX "ai_conversations_account_id_id_key" ON "ai_conversations"("account_id", "id");

-- CreateIndex
CREATE INDEX "ai_messages_account_id_idx" ON "ai_messages"("account_id");

-- CreateIndex
CREATE INDEX "ai_messages_conversation_id_created_at_idx" ON "ai_messages"("conversation_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "ai_connections_token_hash_key" ON "ai_connections"("token_hash");

-- CreateIndex
CREATE INDEX "ai_connections_account_id_idx" ON "ai_connections"("account_id");

-- CreateIndex
CREATE INDEX "ai_connections_membership_id_idx" ON "ai_connections"("membership_id");

-- CreateIndex
CREATE UNIQUE INDEX "ai_connections_account_id_id_key" ON "ai_connections"("account_id", "id");

-- CreateIndex
CREATE INDEX "ai_connection_calls_account_id_idx" ON "ai_connection_calls"("account_id");

-- CreateIndex
CREATE INDEX "ai_connection_calls_connection_id_created_at_idx" ON "ai_connection_calls"("connection_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "planning_limits_membership_id_key" ON "planning_limits"("membership_id");

-- CreateIndex
CREATE UNIQUE INDEX "planning_limits_role_id_key" ON "planning_limits"("role_id");

-- CreateIndex
CREATE INDEX "planning_limits_account_id_idx" ON "planning_limits"("account_id");

-- CreateIndex
CREATE INDEX "shift_suggestion_runs_account_id_idx" ON "shift_suggestion_runs"("account_id");

-- CreateIndex
CREATE INDEX "shift_suggestion_runs_branch_id_week_start_idx" ON "shift_suggestion_runs"("branch_id", "week_start");


-- Yabancı anahtarlar (Prisma şemasında ilişki alanı yok; bkz. 41. aşama planlama tabloları).
ALTER TABLE "ai_settings" ADD CONSTRAINT "ai_settings_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_credit_entries" ADD CONSTRAINT "ai_credit_entries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_conversations" ADD CONSTRAINT "ai_conversations_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_conversations" ADD CONSTRAINT "ai_conversations_membership_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_messages" ADD CONSTRAINT "ai_messages_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_messages" ADD CONSTRAINT "ai_messages_conversation_fkey" FOREIGN KEY ("account_id", "conversation_id") REFERENCES "ai_conversations"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_connections" ADD CONSTRAINT "ai_connections_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_connections" ADD CONSTRAINT "ai_connections_membership_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_connections" ADD CONSTRAINT "ai_connections_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_connection_calls" ADD CONSTRAINT "ai_connection_calls_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ai_connection_calls" ADD CONSTRAINT "ai_connection_calls_connection_fkey" FOREIGN KEY ("account_id", "connection_id") REFERENCES "ai_connections"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "planning_limits" ADD CONSTRAINT "planning_limits_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "planning_limits" ADD CONSTRAINT "planning_limits_membership_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "planning_limits" ADD CONSTRAINT "planning_limits_role_fkey" FOREIGN KEY ("account_id", "role_id") REFERENCES "roles"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shift_suggestion_runs" ADD CONSTRAINT "shift_suggestion_runs_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "shift_suggestion_runs" ADD CONSTRAINT "shift_suggestion_runs_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Değer denetimleri.
ALTER TABLE "ai_settings" ADD CONSTRAINT "ai_settings_values_check" CHECK ("warn_percent" BETWEEN 0 AND 90 AND ("per_user_monthly_limit" IS NULL OR "per_user_monthly_limit" BETWEEN 1 AND 100000));
ALTER TABLE "planning_limits" ADD CONSTRAINT "planning_limits_owner_check" CHECK (("membership_id" IS NULL) <> ("role_id" IS NULL));
ALTER TABLE "planning_limits" ADD CONSTRAINT "planning_limits_values_check" CHECK (
  ("weekly_target_minutes" IS NULL OR "weekly_target_minutes" BETWEEN 0 AND 6000)
  AND ("weekly_max_minutes" IS NULL OR "weekly_max_minutes" BETWEEN 60 AND 6000)
  AND ("daily_max_minutes" IS NULL OR "daily_max_minutes" BETWEEN 60 AND 1440)
  AND ("min_rest_hours" IS NULL OR "min_rest_hours" BETWEEN 0 AND 24)
  AND ("max_consecutive_days" IS NULL OR "max_consecutive_days" BETWEEN 1 AND 13)
);

-- Satır düzeyi güvenlik.
ALTER TABLE "ai_settings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_settings" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ai_settings"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "ai_credit_entries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_credit_entries" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ai_credit_entries"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "ai_conversations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_conversations" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ai_conversations"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "ai_messages" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_messages" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ai_messages"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "ai_connections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_connections" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ai_connections"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "ai_connection_calls" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "ai_connection_calls" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "ai_connection_calls"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "planning_limits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "planning_limits" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "planning_limits"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "shift_suggestion_runs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shift_suggestion_runs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "shift_suggestion_runs"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Dış asistan jetonunun özetinden hangi hesaba ve kişiye ait olduğunu yalnız
-- bu fonksiyon söyler (bkz. sales_api_key_resolve); gerisi o hesabın
-- bağlamında, satır düzeyi güvenlik altında yapılır.
CREATE FUNCTION ai_connection_resolve(hash text)
  RETURNS TABLE (connection_id uuid, account_id uuid, membership_id uuid, user_id uuid, expires_at timestamp)
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT c."id", c."account_id", c."membership_id", c."user_id", c."expires_at"
    FROM "ai_connections" c
    WHERE c."token_hash" = hash AND c."revoked_at" IS NULL
  $$;
REVOKE ALL ON FUNCTION ai_connection_resolve(text) FROM PUBLIC;

-- Yeni izinler mevcut rollere. Modül (AI) yeni ve eski bütün hesaplarda kapalı
-- başlar; izinler modül açılınca etkin olur.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, p.scope::"PermissionScope"
FROM "roles" r
JOIN (VALUES
  ('OWNER', 'AI_USE', 'ACCOUNT'),
  ('OWNER', 'AI_MANAGE', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'AI_USE', 'BUSINESS'),
  ('BRANCH_MANAGER', 'AI_USE', 'BRANCH'),
  ('SHIFT_LEAD', 'AI_USE', 'BRANCH')
) AS p(template, permission, scope)
  ON (p.template = 'OWNER' AND r."is_owner") OR (p.template <> 'OWNER' AND r."template_key" = p.template)
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
