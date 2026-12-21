-- Kapanış turu (k-egitim): eğitim modülü (kurs, ders, hedef kitle, sınav,
-- ilerleme, deneme, sertifika) ve prim paylaşımı (havuz ve kişi satırları).
-- Her tablo hesaba bağlıdır: RLS + FORCE + tenant_isolation.

CREATE TABLE "training_courses" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "title" VARCHAR(160) NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "category" VARCHAR(60),
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "audience_all" BOOLEAN NOT NULL DEFAULT false,
    "pass_score" INTEGER NOT NULL DEFAULT 70,
    "max_attempts" INTEGER NOT NULL DEFAULT 0,
    "due_days" INTEGER,
    "certificate_valid_days" INTEGER,
    "published_at" TIMESTAMP(3),
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "training_courses_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "training_courses_status_check" CHECK ("status" IN ('DRAFT', 'PUBLISHED', 'ARCHIVED')),
    CONSTRAINT "training_courses_title_check" CHECK (length(btrim("title")) > 0),
    CONSTRAINT "training_courses_pass_score_check" CHECK ("pass_score" BETWEEN 0 AND 100),
    CONSTRAINT "training_courses_max_attempts_check" CHECK ("max_attempts" BETWEEN 0 AND 20),
    CONSTRAINT "training_courses_due_days_check" CHECK ("due_days" IS NULL OR "due_days" BETWEEN 1 AND 365),
    CONSTRAINT "training_courses_cert_days_check" CHECK ("certificate_valid_days" IS NULL OR "certificate_valid_days" BETWEEN 1 AND 3650)
);
CREATE UNIQUE INDEX "training_courses_account_id_id_key" ON "training_courses"("account_id", "id");
CREATE INDEX "training_courses_account_id_status_idx" ON "training_courses"("account_id", "status");
ALTER TABLE "training_courses" ADD CONSTRAINT "training_courses_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "training_lessons" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "title" VARCHAR(160) NOT NULL,
    "kind" TEXT NOT NULL,
    "body" TEXT NOT NULL DEFAULT '',
    "url" VARCHAR(1000),
    "file_key" TEXT,
    "file_name" TEXT,
    "file_mime" TEXT,
    "file_size" INTEGER,
    "minutes" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "training_lessons_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "training_lessons_kind_check" CHECK ("kind" IN ('TEXT', 'LINK', 'FILE')),
    CONSTRAINT "training_lessons_url_check" CHECK ("url" IS NULL OR "url" ~ '^https?://'),
    CONSTRAINT "training_lessons_minutes_check" CHECK ("minutes" BETWEEN 0 AND 600)
);
CREATE INDEX "training_lessons_account_id_course_id_idx" ON "training_lessons"("account_id", "course_id");
ALTER TABLE "training_lessons" ADD CONSTRAINT "training_lessons_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "training_lessons" ADD CONSTRAINT "training_lessons_course_fkey" FOREIGN KEY ("account_id", "course_id") REFERENCES "training_courses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "training_audiences" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "business_id" UUID,
    "branch_id" UUID,
    "role_id" UUID,
    "membership_id" UUID,

    CONSTRAINT "training_audiences_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "training_audiences_one_check" CHECK (num_nonnulls("business_id", "branch_id", "role_id", "membership_id") = 1)
);
CREATE INDEX "training_audiences_account_id_course_id_idx" ON "training_audiences"("account_id", "course_id");
ALTER TABLE "training_audiences" ADD CONSTRAINT "training_audiences_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "training_audiences" ADD CONSTRAINT "training_audiences_course_fkey" FOREIGN KEY ("account_id", "course_id") REFERENCES "training_courses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "training_audiences" ADD CONSTRAINT "training_audiences_business_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "training_audiences" ADD CONSTRAINT "training_audiences_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "training_audiences" ADD CONSTRAINT "training_audiences_role_fkey" FOREIGN KEY ("account_id", "role_id") REFERENCES "roles"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "training_audiences" ADD CONSTRAINT "training_audiences_membership_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "training_questions" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "text" VARCHAR(500) NOT NULL,
    "options" JSONB NOT NULL,
    "correct_index" INTEGER NOT NULL,
    "explanation" VARCHAR(500),

    CONSTRAINT "training_questions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "training_questions_options_check" CHECK (jsonb_typeof("options") = 'array' AND jsonb_array_length("options") BETWEEN 2 AND 6),
    CONSTRAINT "training_questions_correct_check" CHECK ("correct_index" >= 0 AND "correct_index" < jsonb_array_length("options"))
);
CREATE INDEX "training_questions_account_id_course_id_idx" ON "training_questions"("account_id", "course_id");
ALTER TABLE "training_questions" ADD CONSTRAINT "training_questions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "training_questions" ADD CONSTRAINT "training_questions_course_fkey" FOREIGN KEY ("account_id", "course_id") REFERENCES "training_courses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "training_progress" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completed_lesson_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "best_score" INTEGER,
    "passed_at" TIMESTAMP(3),
    "completed_at" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "training_progress_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "training_progress_course_id_membership_id_key" ON "training_progress"("course_id", "membership_id");
CREATE INDEX "training_progress_account_id_membership_id_idx" ON "training_progress"("account_id", "membership_id");
ALTER TABLE "training_progress" ADD CONSTRAINT "training_progress_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "training_progress" ADD CONSTRAINT "training_progress_course_fkey" FOREIGN KEY ("account_id", "course_id") REFERENCES "training_courses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "training_progress" ADD CONSTRAINT "training_progress_membership_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "training_attempts" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "score" INTEGER NOT NULL,
    "correct" INTEGER NOT NULL,
    "total" INTEGER NOT NULL,
    "passed" BOOLEAN NOT NULL,
    "answers" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "training_attempts_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "training_attempts_score_check" CHECK ("score" BETWEEN 0 AND 100)
);
CREATE INDEX "training_attempts_account_id_course_id_membership_id_idx" ON "training_attempts"("account_id", "course_id", "membership_id");
ALTER TABLE "training_attempts" ADD CONSTRAINT "training_attempts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "training_attempts" ADD CONSTRAINT "training_attempts_course_fkey" FOREIGN KEY ("account_id", "course_id") REFERENCES "training_courses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "training_attempts" ADD CONSTRAINT "training_attempts_membership_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "training_certificates" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "course_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "number" VARCHAR(24) NOT NULL,
    "course_title" TEXT NOT NULL,
    "person_name" TEXT NOT NULL,
    "score" INTEGER,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3),
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "training_certificates_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "training_certificates_account_id_number_key" ON "training_certificates"("account_id", "number");
CREATE INDEX "training_certificates_account_id_membership_id_idx" ON "training_certificates"("account_id", "membership_id");
CREATE INDEX "training_certificates_course_id_idx" ON "training_certificates"("course_id");
ALTER TABLE "training_certificates" ADD CONSTRAINT "training_certificates_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "training_certificates" ADD CONSTRAINT "training_certificates_course_fkey" FOREIGN KEY ("account_id", "course_id") REFERENCES "training_courses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "training_certificates" ADD CONSTRAINT "training_certificates_membership_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "bonus_shares" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "branch_id" UUID,
    "name" VARCHAR(120) NOT NULL,
    "period_start" DATE NOT NULL,
    "period_end" DATE NOT NULL,
    "pool_amount" INTEGER NOT NULL,
    "source_plan_id" UUID,
    "method" TEXT NOT NULL,
    "hours_source" TEXT NOT NULL DEFAULT 'ATTENDANCE',
    "min_minutes" INTEGER NOT NULL DEFAULT 0,
    "role_weights" JSONB NOT NULL DEFAULT '{}',
    "role_ids" UUID[] DEFAULT ARRAY[]::UUID[],
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "note" VARCHAR(500),
    "calculated_at" TIMESTAMP(3),
    "finalized_at" TIMESTAMP(3),
    "finalized_by_id" UUID,
    "finalized_by_name" TEXT,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bonus_shares_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "bonus_shares_method_check" CHECK ("method" IN ('EQUAL', 'HOURS', 'ROLE', 'HOURS_ROLE', 'MANUAL')),
    CONSTRAINT "bonus_shares_hours_source_check" CHECK ("hours_source" IN ('ATTENDANCE', 'SHIFTS')),
    CONSTRAINT "bonus_shares_status_check" CHECK ("status" IN ('DRAFT', 'FINAL')),
    CONSTRAINT "bonus_shares_pool_check" CHECK ("pool_amount" > 0 AND "pool_amount" <= 100000000000),
    CONSTRAINT "bonus_shares_period_check" CHECK ("period_end" >= "period_start"),
    CONSTRAINT "bonus_shares_min_minutes_check" CHECK ("min_minutes" >= 0)
);
CREATE UNIQUE INDEX "bonus_shares_account_id_id_key" ON "bonus_shares"("account_id", "id");
CREATE INDEX "bonus_shares_account_id_business_id_idx" ON "bonus_shares"("account_id", "business_id");
ALTER TABLE "bonus_shares" ADD CONSTRAINT "bonus_shares_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bonus_shares" ADD CONSTRAINT "bonus_shares_business_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bonus_shares" ADD CONSTRAINT "bonus_shares_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bonus_shares" ADD CONSTRAINT "bonus_shares_plan_fkey" FOREIGN KEY ("account_id", "source_plan_id") REFERENCES "bonus_plans"("account_id", "id") ON DELETE SET NULL ("source_plan_id") ON UPDATE CASCADE;

CREATE TABLE "bonus_share_lines" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "share_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "person_name" TEXT NOT NULL,
    "role_id" UUID,
    "role_name" TEXT NOT NULL,
    "minutes" INTEGER NOT NULL DEFAULT 0,
    "weight" DECIMAL(14,4) NOT NULL DEFAULT 0,
    "manual_percent" DECIMAL(7,3),
    "excluded" BOOLEAN NOT NULL DEFAULT false,
    "amount" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "bonus_share_lines_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "bonus_share_lines_amount_check" CHECK ("amount" >= 0),
    CONSTRAINT "bonus_share_lines_percent_check" CHECK ("manual_percent" IS NULL OR ("manual_percent" >= 0 AND "manual_percent" <= 100))
);
CREATE UNIQUE INDEX "bonus_share_lines_share_id_membership_id_key" ON "bonus_share_lines"("share_id", "membership_id");
CREATE INDEX "bonus_share_lines_account_id_share_id_idx" ON "bonus_share_lines"("account_id", "share_id");
ALTER TABLE "bonus_share_lines" ADD CONSTRAINT "bonus_share_lines_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bonus_share_lines" ADD CONSTRAINT "bonus_share_lines_share_fkey" FOREIGN KEY ("account_id", "share_id") REFERENCES "bonus_shares"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "bonus_share_lines" ADD CONSTRAINT "bonus_share_lines_membership_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "training_courses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "training_courses" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "training_courses" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "training_lessons" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "training_lessons" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "training_lessons" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "training_audiences" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "training_audiences" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "training_audiences" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "training_questions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "training_questions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "training_questions" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "training_progress" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "training_progress" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "training_progress" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "training_attempts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "training_attempts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "training_attempts" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "training_certificates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "training_certificates" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "training_certificates" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "bonus_shares" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "bonus_shares" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "bonus_shares" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "bonus_share_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "bonus_share_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "bonus_share_lines" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
