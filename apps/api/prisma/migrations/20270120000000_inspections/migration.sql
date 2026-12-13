-- 44. aşama: operasyon denetimi. Soru bankası (bölüm ve soru), denetim
-- formu, şubeye zamanlanmış denetim, tarihli denetim kaydı, yanıt ve fotoğraf.
-- Yeni izinler: INSPECTION_MANAGE, INSPECTION_PERFORM, INSPECTION_VIEW.

CREATE TYPE "InspectionAnswerType" AS ENUM ('YES_NO', 'SCALE', 'NUMBER', 'TEXT');

CREATE TYPE "InspectionPhotoRule" AS ENUM ('NONE', 'ALWAYS', 'ON_FAIL');

CREATE TYPE "InspectionStatus" AS ENUM ('PLANNED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED');

CREATE TYPE "InspectionFrequency" AS ENUM ('WEEKLY', 'MONTHLY');

CREATE TABLE "inspection_sections" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inspection_sections_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inspection_questions" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "section_id" UUID,
    "text" TEXT NOT NULL,
    "guidance" TEXT,
    "answer_type" "InspectionAnswerType" NOT NULL DEFAULT 'YES_NO',
    "weight" INTEGER NOT NULL DEFAULT 1,
    "critical" BOOLEAN NOT NULL DEFAULT false,
    "photo_rule" "InspectionPhotoRule" NOT NULL DEFAULT 'NONE',
    "note_on_fail" BOOLEAN NOT NULL DEFAULT false,
    "allow_na" BOOLEAN NOT NULL DEFAULT true,
    "number_min" DOUBLE PRECISION,
    "number_max" DOUBLE PRECISION,
    "number_unit" TEXT,
    "sort_order" INTEGER NOT NULL DEFAULT 0,
    "archived_at" TIMESTAMP(3),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inspection_questions_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inspection_forms" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "question_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "pass_pct" INTEGER NOT NULL DEFAULT 80,
    "business_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "auto_tasks" BOOLEAN NOT NULL DEFAULT true,
    "task_due_days" INTEGER NOT NULL DEFAULT 3,
    "archived_at" TIMESTAMP(3),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inspection_forms_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inspection_schedules" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "frequency" "InspectionFrequency" NOT NULL,
    "weekdays" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "month_days" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "due_time" TEXT NOT NULL DEFAULT '18:00',
    "auditor_id" UUID,
    "archived_at" TIMESTAMP(3),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inspection_schedules_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inspections" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "form_id" UUID NOT NULL,
    "form_name" TEXT NOT NULL,
    "schedule_id" UUID,
    "status" "InspectionStatus" NOT NULL DEFAULT 'PLANNED',
    "planned_day" DATE NOT NULL,
    "due_at" TIMESTAMP(3),
    "auditor_id" UUID,
    "started_at" TIMESTAMP(3),
    "started_by_id" UUID,
    "completed_at" TIMESTAMP(3),
    "completed_by_id" UUID,
    "completed_by_name" TEXT,
    "pass_pct" INTEGER NOT NULL,
    "auto_tasks" BOOLEAN NOT NULL DEFAULT true,
    "task_due_days" INTEGER NOT NULL DEFAULT 3,
    "earned" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "possible" DOUBLE PRECISION NOT NULL DEFAULT 0,
    "score_pct" DOUBLE PRECISION,
    "passed" BOOLEAN,
    "critical_failed" INTEGER NOT NULL DEFAULT 0,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "question_count" INTEGER NOT NULL DEFAULT 0,
    "summary" TEXT,
    "cancel_reason" TEXT,
    "overdue_notified_at" TIMESTAMP(3),
    "archived_at" TIMESTAMP(3),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "inspections_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inspection_answers" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "inspection_id" UUID NOT NULL,
    "question_id" UUID,
    "sort_order" INTEGER NOT NULL,
    "section_name" TEXT,
    "text" TEXT NOT NULL,
    "guidance" TEXT,
    "answer_type" "InspectionAnswerType" NOT NULL,
    "weight" INTEGER NOT NULL,
    "critical" BOOLEAN NOT NULL DEFAULT false,
    "photo_rule" "InspectionPhotoRule" NOT NULL DEFAULT 'NONE',
    "note_on_fail" BOOLEAN NOT NULL DEFAULT false,
    "allow_na" BOOLEAN NOT NULL DEFAULT true,
    "number_min" DOUBLE PRECISION,
    "number_max" DOUBLE PRECISION,
    "number_unit" TEXT,
    "answered" BOOLEAN NOT NULL DEFAULT false,
    "na" BOOLEAN NOT NULL DEFAULT false,
    "yes" BOOLEAN,
    "scale" INTEGER,
    "number" DOUBLE PRECISION,
    "text_value" TEXT,
    "note" TEXT,
    "earned" DOUBLE PRECISION,
    "passed" BOOLEAN,
    "answered_at" TIMESTAMP(3),
    "answered_by_id" UUID,
    "corrective_task_id" UUID,

    CONSTRAINT "inspection_answers_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "inspection_photos" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "inspection_id" UUID NOT NULL,
    "answer_id" UUID NOT NULL,
    "storage_key" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "inspection_photos_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "inspection_sections_account_id_idx" ON "inspection_sections"("account_id");

CREATE UNIQUE INDEX "inspection_sections_account_id_id_key" ON "inspection_sections"("account_id", "id");

CREATE INDEX "inspection_questions_account_id_idx" ON "inspection_questions"("account_id");

CREATE UNIQUE INDEX "inspection_questions_account_id_id_key" ON "inspection_questions"("account_id", "id");

CREATE INDEX "inspection_forms_account_id_idx" ON "inspection_forms"("account_id");

CREATE UNIQUE INDEX "inspection_forms_account_id_id_key" ON "inspection_forms"("account_id", "id");

CREATE INDEX "inspection_schedules_account_id_idx" ON "inspection_schedules"("account_id");

CREATE INDEX "inspection_schedules_branch_id_idx" ON "inspection_schedules"("branch_id");

CREATE UNIQUE INDEX "inspection_schedules_account_id_id_key" ON "inspection_schedules"("account_id", "id");

CREATE INDEX "inspections_account_id_idx" ON "inspections"("account_id");

CREATE INDEX "inspections_branch_id_planned_day_idx" ON "inspections"("branch_id", "planned_day");

CREATE INDEX "inspections_status_idx" ON "inspections"("status");

CREATE UNIQUE INDEX "inspections_account_id_id_key" ON "inspections"("account_id", "id");

CREATE UNIQUE INDEX "inspections_schedule_id_planned_day_key" ON "inspections"("schedule_id", "planned_day");

CREATE INDEX "inspection_answers_account_id_idx" ON "inspection_answers"("account_id");

CREATE INDEX "inspection_answers_question_id_idx" ON "inspection_answers"("question_id");

CREATE INDEX "inspection_answers_corrective_task_id_idx" ON "inspection_answers"("corrective_task_id");

CREATE UNIQUE INDEX "inspection_answers_account_id_id_key" ON "inspection_answers"("account_id", "id");

CREATE UNIQUE INDEX "inspection_answers_inspection_id_sort_order_key" ON "inspection_answers"("inspection_id", "sort_order");

CREATE INDEX "inspection_photos_account_id_idx" ON "inspection_photos"("account_id");

CREATE INDEX "inspection_photos_answer_id_idx" ON "inspection_photos"("answer_id");

ALTER TABLE "inspection_sections" ADD CONSTRAINT "inspection_sections_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "inspection_questions" ADD CONSTRAINT "inspection_questions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "inspection_questions" ADD CONSTRAINT "inspection_questions_account_id_section_id_fkey" FOREIGN KEY ("account_id", "section_id") REFERENCES "inspection_sections"("account_id", "id") ON DELETE SET NULL ("section_id") ON UPDATE CASCADE;

ALTER TABLE "inspection_forms" ADD CONSTRAINT "inspection_forms_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "inspection_schedules" ADD CONSTRAINT "inspection_schedules_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "inspection_schedules" ADD CONSTRAINT "inspection_schedules_account_id_form_id_fkey" FOREIGN KEY ("account_id", "form_id") REFERENCES "inspection_forms"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "inspection_schedules" ADD CONSTRAINT "inspection_schedules_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "inspection_schedules" ADD CONSTRAINT "inspection_schedules_account_id_auditor_id_fkey" FOREIGN KEY ("account_id", "auditor_id") REFERENCES "memberships"("account_id", "id") ON DELETE SET NULL ("auditor_id") ON UPDATE CASCADE;

ALTER TABLE "inspections" ADD CONSTRAINT "inspections_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "inspections" ADD CONSTRAINT "inspections_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "inspections" ADD CONSTRAINT "inspections_account_id_form_id_fkey" FOREIGN KEY ("account_id", "form_id") REFERENCES "inspection_forms"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "inspections" ADD CONSTRAINT "inspections_account_id_schedule_id_fkey" FOREIGN KEY ("account_id", "schedule_id") REFERENCES "inspection_schedules"("account_id", "id") ON DELETE SET NULL ("schedule_id") ON UPDATE CASCADE;

ALTER TABLE "inspections" ADD CONSTRAINT "inspections_account_id_auditor_id_fkey" FOREIGN KEY ("account_id", "auditor_id") REFERENCES "memberships"("account_id", "id") ON DELETE SET NULL ("auditor_id") ON UPDATE CASCADE;

ALTER TABLE "inspection_answers" ADD CONSTRAINT "inspection_answers_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "inspection_answers" ADD CONSTRAINT "inspection_answers_account_id_inspection_id_fkey" FOREIGN KEY ("account_id", "inspection_id") REFERENCES "inspections"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "inspection_answers" ADD CONSTRAINT "inspection_answers_corrective_task_id_fkey" FOREIGN KEY ("corrective_task_id") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "inspection_photos" ADD CONSTRAINT "inspection_photos_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "inspection_photos" ADD CONSTRAINT "inspection_photos_account_id_inspection_id_fkey" FOREIGN KEY ("account_id", "inspection_id") REFERENCES "inspections"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "inspection_photos" ADD CONSTRAINT "inspection_photos_account_id_answer_id_fkey" FOREIGN KEY ("account_id", "answer_id") REFERENCES "inspection_answers"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Değer denetimleri.
ALTER TABLE "inspection_questions" ADD CONSTRAINT "inspection_questions_weight_check" CHECK ("weight" BETWEEN 1 AND 100);
ALTER TABLE "inspection_forms" ADD CONSTRAINT "inspection_forms_pass_pct_check" CHECK ("pass_pct" BETWEEN 1 AND 100);
ALTER TABLE "inspection_forms" ADD CONSTRAINT "inspection_forms_task_due_days_check" CHECK ("task_due_days" BETWEEN 0 AND 60);
ALTER TABLE "inspections" ADD CONSTRAINT "inspections_pass_pct_check" CHECK ("pass_pct" BETWEEN 1 AND 100);
ALTER TABLE "inspection_answers" ADD CONSTRAINT "inspection_answers_scale_check" CHECK ("scale" IS NULL OR "scale" BETWEEN 1 AND 5);

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "inspection_sections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "inspection_sections" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "inspection_sections"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "inspection_questions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "inspection_questions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "inspection_questions"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "inspection_forms" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "inspection_forms" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "inspection_forms"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "inspection_schedules" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "inspection_schedules" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "inspection_schedules"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "inspections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "inspections" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "inspections"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "inspection_answers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "inspection_answers" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "inspection_answers"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "inspection_photos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "inspection_photos" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "inspection_photos"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Zamanlanmış iş: etkin zamanlaması olan, yazılabilir hesaplar.
-- (Zamanlayıcı hesap bağlamı olmadan çalışır; yalnızca hesap kimliği döner.)
CREATE FUNCTION inspection_schedule_account_ids()
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT DISTINCT s."account_id" FROM "inspection_schedules" s
    JOIN "accounts" a ON a."id" = s."account_id"
    WHERE s."archived_at" IS NULL AND a."status" IN ('TRIAL', 'ACTIVE')
  $$;
REVOKE ALL ON FUNCTION inspection_schedule_account_ids() FROM PUBLIC;

-- Hazır "Denetçi" rolü mevcut hesaplara da eklenir (aynı adda rol varsa eklenmez).
ALTER TABLE "roles" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "roles" ("id", "account_id", "name", "description", "template_key", "is_owner", "created_at", "updated_at")
SELECT gen_random_uuid(), a."id", 'Denetçi', 'Bağlı olduğu işletmelerin şubelerinde operasyon denetimi yapar ve sonuçları görür.', 'AUDITOR', false, now(), now()
FROM "accounts" a
WHERE NOT EXISTS (SELECT 1 FROM "roles" r WHERE r."account_id" = a."id" AND (r."name" = 'Denetçi' OR r."template_key" = 'AUDITOR'));
ALTER TABLE "roles" FORCE ROW LEVEL SECURITY;

-- Yeni izinler mevcut rollere (bkz. 20261217000000_sales): sahip ve şablondan
-- gelen roller kendi kapsamlarında alır.
ALTER TABLE "role_permissions" NO FORCE ROW LEVEL SECURITY;
INSERT INTO "role_permissions" ("id", "account_id", "role_id", "permission", "scope")
SELECT gen_random_uuid(), r."account_id", r."id", p.permission, p.scope::"PermissionScope"
FROM "roles" r
JOIN (VALUES
  ('OWNER', 'INSPECTION_MANAGE', 'ACCOUNT'),
  ('OWNER', 'INSPECTION_PERFORM', 'ACCOUNT'),
  ('OWNER', 'INSPECTION_VIEW', 'ACCOUNT'),
  ('BUSINESS_MANAGER', 'INSPECTION_MANAGE', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'INSPECTION_PERFORM', 'BUSINESS'),
  ('BUSINESS_MANAGER', 'INSPECTION_VIEW', 'BUSINESS'),
  ('BRANCH_MANAGER', 'INSPECTION_MANAGE', 'BRANCH'),
  ('BRANCH_MANAGER', 'INSPECTION_PERFORM', 'BRANCH'),
  ('BRANCH_MANAGER', 'INSPECTION_VIEW', 'BRANCH'),
  ('SHIFT_LEAD', 'INSPECTION_PERFORM', 'OWN'),
  ('AUDITOR', 'BUSINESS_VIEW', 'BUSINESS'),
  ('AUDITOR', 'BRANCH_VIEW', 'BUSINESS'),
  ('AUDITOR', 'INSPECTION_PERFORM', 'BUSINESS'),
  ('AUDITOR', 'INSPECTION_VIEW', 'BUSINESS'),
  ('AUDITOR', 'ATTENDANCE_SELF', 'OWN'),
  ('AUDITOR', 'LEAVE_REQUEST', 'OWN')
) AS p(template, permission, scope)
  ON (p.template = 'OWNER' AND r."is_owner") OR (p.template <> 'OWNER' AND r."template_key" = p.template)
ON CONFLICT ("role_id", "permission") DO NOTHING;
ALTER TABLE "role_permissions" FORCE ROW LEVEL SECURITY;
