-- Kardo üstünlük turu (rapor3): arka planda hazırlanan rapor dosyaları ve
-- e-postayla rapor aboneliği.
--
--  * report_files: kuyruğa alınan büyük dışa aktarmalar. Dosyanın içeriği
--    veritabanında değil, yükleme klasöründe (UPLOAD_DIR/reports/<hesap>/<id>.bin)
--    durur; tablo yalnız kaydı ve durumu taşır. Süresi dolan dosya silinir.
--  * report_subscriptions: günlük/haftalık özet e-postası, alıcı listesi ve
--    şube kapsamıyla.
--  * report_deliveries: her alıcıya her gönderimin teslim kaydı. Aynı dönem
--    aynı alıcıya iki kez gitmesin diye (abonelik, dönem, alıcı) tekildir.
--
-- Yıkıcı değildir: yalnız yeni tablolar ve bir işlev eklenir.
-- Geri almak için: DROP FUNCTION report_job_account_ids(timestamp);
--   DROP TABLE "report_deliveries", "report_subscriptions", "report_files";

CREATE TABLE "report_files" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "created_by_id" UUID NOT NULL,
    "created_by_name" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "report_slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "format" TEXT NOT NULL,
    "params" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "file_name" TEXT,
    "mime" TEXT,
    "size_bytes" INTEGER,
    "row_count" INTEGER,
    "error" TEXT,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "report_files_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "report_files_status_check" CHECK ("status" IN ('PENDING', 'RUNNING', 'READY', 'FAILED')),
    CONSTRAINT "report_files_format_check" CHECK ("format" IN ('csv', 'xlsx'))
);

CREATE TABLE "report_subscriptions" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sections" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "frequency" TEXT NOT NULL,
    "weekday" INTEGER,
    "send_hour" INTEGER NOT NULL,
    "time_zone" TEXT NOT NULL DEFAULT 'Europe/Istanbul',
    "business_id" UUID,
    "branch_id" UUID,
    "member_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "emails" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "active" BOOLEAN NOT NULL DEFAULT true,
    "owner_user_id" UUID NOT NULL,
    "owner_name" TEXT NOT NULL,
    "next_run_at" TIMESTAMP(3) NOT NULL,
    "last_run_at" TIMESTAMP(3),
    "last_status" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "report_subscriptions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "report_subscriptions_frequency_check" CHECK ("frequency" IN ('DAILY', 'WEEKLY')),
    CONSTRAINT "report_subscriptions_weekday_check" CHECK ("weekday" IS NULL OR "weekday" BETWEEN 1 AND 7),
    CONSTRAINT "report_subscriptions_hour_check" CHECK ("send_hour" BETWEEN 0 AND 23)
);

CREATE TABLE "report_deliveries" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "subscription_id" UUID NOT NULL,
    "run_key" TEXT NOT NULL,
    "is_test" BOOLEAN NOT NULL DEFAULT false,
    "recipient" TEXT NOT NULL,
    "recipient_member_id" UUID,
    "status" TEXT NOT NULL,
    "error" TEXT,
    "subject" TEXT NOT NULL,
    "period_from" DATE,
    "period_to" DATE,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "report_deliveries_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "report_deliveries_status_check" CHECK ("status" IN ('SENT', 'FAILED', 'SKIPPED'))
);

CREATE UNIQUE INDEX "report_files_account_id_id_key" ON "report_files"("account_id", "id");
CREATE INDEX "report_files_account_id_created_by_id_created_at_idx" ON "report_files"("account_id", "created_by_id", "created_at");
CREATE INDEX "report_files_status_idx" ON "report_files"("status");
CREATE INDEX "report_files_expires_at_idx" ON "report_files"("expires_at");
CREATE UNIQUE INDEX "report_subscriptions_account_id_id_key" ON "report_subscriptions"("account_id", "id");
CREATE INDEX "report_subscriptions_active_next_run_at_idx" ON "report_subscriptions"("active", "next_run_at");
CREATE INDEX "report_subscriptions_account_id_idx" ON "report_subscriptions"("account_id");
CREATE UNIQUE INDEX "report_deliveries_subscription_id_run_key_recipient_key" ON "report_deliveries"("subscription_id", "run_key", "recipient");
CREATE INDEX "report_deliveries_account_id_subscription_id_created_at_idx" ON "report_deliveries"("account_id", "subscription_id", "created_at");

ALTER TABLE "report_files" ADD CONSTRAINT "report_files_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "report_subscriptions" ADD CONSTRAINT "report_subscriptions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "report_deliveries" ADD CONSTRAINT "report_deliveries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "report_deliveries" ADD CONSTRAINT "report_deliveries_account_id_subscription_id_fkey" FOREIGN KEY ("account_id", "subscription_id") REFERENCES "report_subscriptions"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "report_files" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "report_files" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "report_files"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "report_subscriptions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "report_subscriptions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "report_subscriptions"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "report_deliveries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "report_deliveries" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "report_deliveries"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Zamanlayıcının dolaştığı hesaplar: bekleyen ya da süresi dolmuş dosyası,
-- zamanı gelmiş etkin aboneliği olanlar. RLS'yi aşmadan hesap listesi
-- alınamadığı için yalnızca kimlik döndüren SECURITY DEFINER işlev.
CREATE FUNCTION report_job_account_ids(at_time timestamp)
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT f."account_id" FROM "report_files" f
      WHERE f."status" IN ('PENDING', 'RUNNING') OR f."expires_at" <= at_time
    UNION
    SELECT s."account_id" FROM "report_subscriptions" s
      WHERE s."active" AND s."next_run_at" <= at_time
  $$;
REVOKE ALL ON FUNCTION report_job_account_ids(timestamp) FROM PUBLIC;
