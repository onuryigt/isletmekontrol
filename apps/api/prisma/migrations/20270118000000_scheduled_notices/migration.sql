-- 42. aşama: zamanlanmış bildirimler (vardiya, geç kalma, çıkış ve görev
-- hatırlatmaları) ve yönetici duyuruları (hedef kitle, görsel, şablon,
-- okundu bilgisi).
CREATE TYPE "AnnouncementAudience" AS ENUM ('ALL', 'MEMBERS', 'ON_SHIFT');
CREATE TYPE "AnnouncementStatus" AS ENUM ('DRAFT', 'SCHEDULED', 'SENT');

-- Çalışanın vardiyayı gördüğünü onayladığı an.
ALTER TABLE "shifts" ADD COLUMN "confirmed_at" TIMESTAMP(3);

-- Vardiyanın saati, şubesi ya da kişisi değişince onay düşer: çalışan yeni
-- hâlini görüp yeniden onaylar. Değişikliği hangi uç yaparsa yapsın
-- (planlama, talep, takas, şablon) aynı kural geçerli olsun diye tetikleyiciyle.
CREATE FUNCTION shifts_reset_confirmation() RETURNS trigger
  LANGUAGE plpgsql AS
  $$
  BEGIN
    IF NEW."confirmed_at" IS NOT DISTINCT FROM OLD."confirmed_at" AND (
         NEW."starts_at" IS DISTINCT FROM OLD."starts_at" OR
         NEW."ends_at" IS DISTINCT FROM OLD."ends_at" OR
         NEW."branch_id" IS DISTINCT FROM OLD."branch_id" OR
         NEW."membership_id" IS DISTINCT FROM OLD."membership_id") THEN
      NEW."confirmed_at" := NULL;
    END IF;
    RETURN NEW;
  END
  $$;
CREATE TRIGGER shifts_reset_confirmation BEFORE UPDATE ON "shifts"
  FOR EACH ROW EXECUTE FUNCTION shifts_reset_confirmation();

CREATE TABLE "reminder_policies" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "shift_evening_enabled" BOOLEAN NOT NULL DEFAULT true,
    "shift_evening_minute" INTEGER NOT NULL DEFAULT 1200,
    "shift_before_enabled" BOOLEAN NOT NULL DEFAULT true,
    "shift_before_minutes" INTEGER NOT NULL DEFAULT 60,
    "remind_unconfirmed" BOOLEAN NOT NULL DEFAULT true,
    "late_tolerance_minutes" INTEGER NOT NULL DEFAULT 5,
    "not_started_enabled" BOOLEAN NOT NULL DEFAULT true,
    "not_started_minutes" INTEGER NOT NULL DEFAULT 15,
    "late_arrival_enabled" BOOLEAN NOT NULL DEFAULT true,
    "late_arrival_minutes" INTEGER NOT NULL DEFAULT 15,
    "clock_out_enabled" BOOLEAN NOT NULL DEFAULT true,
    "clock_out_minutes" INTEGER NOT NULL DEFAULT 30,
    "clock_out_escalate_minutes" INTEGER NOT NULL DEFAULT 120,
    "task_due_enabled" BOOLEAN NOT NULL DEFAULT true,
    "task_due_minutes" INTEGER NOT NULL DEFAULT 30,
    "task_overdue_enabled" BOOLEAN NOT NULL DEFAULT true,
    "task_digest_enabled" BOOLEAN NOT NULL DEFAULT true,
    "task_digest_minute" INTEGER NOT NULL DEFAULT 1140,
    "updated_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reminder_policies_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "reminder_policies_evening_check" CHECK ("shift_evening_minute" BETWEEN 0 AND 1439),
    CONSTRAINT "reminder_policies_digest_check" CHECK ("task_digest_minute" BETWEEN 0 AND 1439),
    CONSTRAINT "reminder_policies_minutes_check" CHECK (
      "shift_before_minutes" BETWEEN 5 AND 720 AND
      "late_tolerance_minutes" BETWEEN 0 AND 120 AND
      "not_started_minutes" BETWEEN 1 AND 240 AND
      "late_arrival_minutes" BETWEEN 1 AND 240 AND
      "clock_out_minutes" BETWEEN 5 AND 720 AND
      "clock_out_escalate_minutes" BETWEEN 5 AND 1440 AND
      "task_due_minutes" BETWEEN 5 AND 1440)
);

CREATE TABLE "scheduled_notice_logs" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "kind" TEXT NOT NULL,
    "dedupe_key" TEXT NOT NULL,
    "membership_id" UUID,
    "branch_id" UUID,
    "entity_type" TEXT,
    "entity_id" UUID,
    "recipients" INTEGER NOT NULL DEFAULT 0,
    "summary" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scheduled_notice_logs_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "announcements" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "audience" "AnnouncementAudience" NOT NULL DEFAULT 'ALL',
    "branch_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "member_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
    "status" "AnnouncementStatus" NOT NULL DEFAULT 'DRAFT',
    "send_at" TIMESTAMP(3),
    "sent_at" TIMESTAMP(3),
    "recipient_count" INTEGER NOT NULL DEFAULT 0,
    "image_key" TEXT,
    "image_mime" TEXT,
    "image_size" INTEGER,
    "template_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_by_membership_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "last_reminder_at" TIMESTAMP(3),
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "announcements_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "announcement_recipients" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "announcement_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "announcement_recipients_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "announcement_templates" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "audience" "AnnouncementAudience" NOT NULL DEFAULT 'ALL',
    "image_key" TEXT,
    "image_mime" TEXT,
    "image_size" INTEGER,
    "use_count" INTEGER NOT NULL DEFAULT 0,
    "last_used_at" TIMESTAMP(3),
    "created_by_id" UUID NOT NULL,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "announcement_templates_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "reminder_policies_account_id_business_id_key" ON "reminder_policies"("account_id", "business_id");
CREATE UNIQUE INDEX "reminder_policies_business_id_key" ON "reminder_policies"("business_id");
CREATE INDEX "reminder_policies_account_id_idx" ON "reminder_policies"("account_id");
CREATE UNIQUE INDEX "scheduled_notice_logs_account_id_dedupe_key_key" ON "scheduled_notice_logs"("account_id", "dedupe_key");
CREATE INDEX "scheduled_notice_logs_account_id_created_at_idx" ON "scheduled_notice_logs"("account_id", "created_at");
CREATE INDEX "scheduled_notice_logs_account_id_entity_id_idx" ON "scheduled_notice_logs"("account_id", "entity_id");
CREATE UNIQUE INDEX "announcements_account_id_id_key" ON "announcements"("account_id", "id");
CREATE INDEX "announcements_account_id_status_send_at_idx" ON "announcements"("account_id", "status", "send_at");
CREATE INDEX "announcements_account_id_created_at_idx" ON "announcements"("account_id", "created_at");
CREATE UNIQUE INDEX "announcement_recipients_announcement_id_membership_id_key" ON "announcement_recipients"("announcement_id", "membership_id");
CREATE INDEX "announcement_recipients_account_id_idx" ON "announcement_recipients"("account_id");
CREATE INDEX "announcement_recipients_membership_id_read_at_idx" ON "announcement_recipients"("membership_id", "read_at");
CREATE INDEX "announcement_templates_account_id_idx" ON "announcement_templates"("account_id");

ALTER TABLE "reminder_policies" ADD CONSTRAINT "reminder_policies_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "reminder_policies" ADD CONSTRAINT "reminder_policies_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "scheduled_notice_logs" ADD CONSTRAINT "scheduled_notice_logs_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "announcements" ADD CONSTRAINT "announcements_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "announcement_recipients" ADD CONSTRAINT "announcement_recipients_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "announcement_recipients" ADD CONSTRAINT "announcement_recipients_account_id_announcement_id_fkey" FOREIGN KEY ("account_id", "announcement_id") REFERENCES "announcements"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "announcement_recipients" ADD CONSTRAINT "announcement_recipients_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "announcement_templates" ADD CONSTRAINT "announcement_templates_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "reminder_policies" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "reminder_policies" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "reminder_policies"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "scheduled_notice_logs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "scheduled_notice_logs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "scheduled_notice_logs"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "announcements" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "announcements" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "announcements"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "announcement_recipients" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "announcement_recipients" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "announcement_recipients"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "announcement_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "announcement_templates" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "announcement_templates"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Zamanlanmış iş: hatırlatılacak bir şeyi olabilecek, yazılabilir hesaplar
-- (yakın zamanda vardiyası, açık giriş kaydı, son zamanı yakın görevi ya da
-- gönderim zamanı gelmiş duyurusu olan). Yalnızca hesap kimliği döner.
CREATE FUNCTION scheduled_notice_account_ids(at_time timestamp)
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT a."id" FROM "accounts" a
    WHERE a."status" IN ('TRIAL', 'ACTIVE') AND (
      EXISTS (SELECT 1 FROM "shifts" s WHERE s."account_id" = a."id"
              AND s."starts_at" < at_time + interval '2 days' AND s."ends_at" > at_time - interval '1 day')
      OR EXISTS (SELECT 1 FROM "attendance_records" r WHERE r."account_id" = a."id" AND r."clock_out_at" IS NULL)
      OR EXISTS (SELECT 1 FROM "tasks" t WHERE t."account_id" = a."id" AND t."due_at" IS NOT NULL
                 AND t."due_at" BETWEEN at_time - interval '3 days' AND at_time + interval '1 day')
      OR EXISTS (SELECT 1 FROM "announcements" n WHERE n."account_id" = a."id"
                 AND n."status" = 'SCHEDULED' AND n."send_at" <= at_time)
    )
  $$;
REVOKE ALL ON FUNCTION scheduled_notice_account_ids(timestamp) FROM PUBLIC;

-- Yeni izin mevcut rollere: sahip ve şablondan gelen yönetici rolleri kendi
-- kapsamlarında alır.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, p.scope::"PermissionScope"
FROM "roles" r
JOIN (VALUES
  ('OWNER', 'ANNOUNCEMENT_MANAGE', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'ANNOUNCEMENT_MANAGE', 'BUSINESS'),
  ('BRANCH_MANAGER', 'ANNOUNCEMENT_MANAGE', 'BRANCH')
) AS p(template, permission, scope)
  ON (p.template = 'OWNER' AND r."is_owner") OR (p.template <> 'OWNER' AND r."template_key" = p.template)
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
