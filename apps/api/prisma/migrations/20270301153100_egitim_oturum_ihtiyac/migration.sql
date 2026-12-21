-- Kapanış turu (k-egitim): yüz yüze eğitim oturumu ve eğitim ihtiyacı kaydı.
-- Her yeni tablo hesaba bağlıdır: RLS + FORCE + tenant_isolation.

-- Bağımsız oturumda verilen sertifika kursa değil oturuma bağlanır.
ALTER TABLE "training_certificates" ALTER COLUMN "course_id" DROP NOT NULL;
ALTER TABLE "training_certificates" ADD COLUMN "session_id" UUID;

CREATE TABLE "training_sessions" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "course_id" UUID,
    "branch_id" UUID,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "location" TEXT NOT NULL,
    "trainer_name" TEXT NOT NULL,
    "trainer_membership_id" UUID,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "capacity" INTEGER,
    "waitlist" BOOLEAN NOT NULL DEFAULT true,
    "certificate" BOOLEAN NOT NULL DEFAULT true,
    "status" TEXT NOT NULL DEFAULT 'PLANNED',
    "check_in_code" VARCHAR(8) NOT NULL,
    "created_by_id" UUID,
    "created_by_name" TEXT NOT NULL DEFAULT '',
    "closed_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "cancel_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "training_sessions_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "training_sessions_status_check" CHECK ("status" IN ('PLANNED', 'DONE', 'CANCELLED')),
    CONSTRAINT "training_sessions_capacity_check" CHECK ("capacity" IS NULL OR ("capacity" > 0 AND "capacity" <= 1000)),
    CONSTRAINT "training_sessions_time_check" CHECK ("ends_at" > "starts_at"),
    CONSTRAINT "training_sessions_title_check" CHECK (length("title") BETWEEN 1 AND 160)
);
CREATE UNIQUE INDEX "training_sessions_account_id_id_key" ON "training_sessions"("account_id", "id");
CREATE INDEX "training_sessions_account_id_starts_at_idx" ON "training_sessions"("account_id", "starts_at");
CREATE INDEX "training_sessions_course_id_idx" ON "training_sessions"("course_id");
ALTER TABLE "training_sessions" ADD CONSTRAINT "training_sessions_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "training_sessions" ADD CONSTRAINT "training_sessions_course_fkey" FOREIGN KEY ("account_id", "course_id") REFERENCES "training_courses"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "training_sessions" ADD CONSTRAINT "training_sessions_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "training_sessions" ADD CONSTRAINT "training_sessions_trainer_fkey" FOREIGN KEY ("account_id", "trainer_membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "training_session_attendees" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "session_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "person_name" TEXT NOT NULL,
    "rsvp" TEXT NOT NULL DEFAULT 'INVITED',
    "responded_at" TIMESTAMP(3),
    "waitlisted_at" TIMESTAMP(3),
    "decline_reason" TEXT,
    "checked_in_at" TIMESTAMP(3),
    "check_in_method" TEXT,
    "checked_in_by_name" TEXT,
    "completed_at" TIMESTAMP(3),
    "certificate_id" UUID,
    "rating" INTEGER,
    "feedback" TEXT,
    "feedback_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "training_session_attendees_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "training_session_attendees_rsvp_check" CHECK ("rsvp" IN ('INVITED', 'ACCEPTED', 'DECLINED', 'WAITLIST')),
    CONSTRAINT "training_session_attendees_method_check" CHECK ("check_in_method" IS NULL OR "check_in_method" IN ('PANEL', 'CODE')),
    CONSTRAINT "training_session_attendees_rating_check" CHECK ("rating" IS NULL OR "rating" BETWEEN 1 AND 5)
);
CREATE UNIQUE INDEX "training_session_attendees_session_id_membership_id_key" ON "training_session_attendees"("session_id", "membership_id");
CREATE INDEX "training_session_attendees_account_id_membership_id_idx" ON "training_session_attendees"("account_id", "membership_id");
ALTER TABLE "training_session_attendees" ADD CONSTRAINT "training_session_attendees_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "training_session_attendees" ADD CONSTRAINT "training_session_attendees_session_fkey" FOREIGN KEY ("account_id", "session_id") REFERENCES "training_sessions"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "training_session_attendees" ADD CONSTRAINT "training_session_attendees_membership_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "training_certificates" ADD CONSTRAINT "training_certificates_session_fkey" FOREIGN KEY ("account_id", "session_id") REFERENCES "training_sessions"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "training_certificates" ADD CONSTRAINT "training_certificates_origin_check" CHECK ("course_id" IS NOT NULL OR "session_id" IS NOT NULL);
CREATE INDEX "training_certificates_session_id_idx" ON "training_certificates"("session_id");

CREATE TABLE "training_needs" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID,
    "branch_id" UUID,
    "subject" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "priority" TEXT NOT NULL DEFAULT 'MEDIUM',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "requested_by_id" UUID,
    "requested_by_name" TEXT NOT NULL DEFAULT '',
    "source_type" TEXT,
    "source_id" UUID,
    "source_label" TEXT,
    "course_id" UUID,
    "session_id" UUID,
    "note" TEXT,
    "closed_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "training_needs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "training_needs_priority_check" CHECK ("priority" IN ('LOW', 'MEDIUM', 'HIGH')),
    CONSTRAINT "training_needs_status_check" CHECK ("status" IN ('OPEN', 'PLANNED', 'DONE', 'REJECTED')),
    CONSTRAINT "training_needs_source_check" CHECK (("source_type" IS NULL AND "source_id" IS NULL) OR ("source_type" IN ('INSPECTION', 'COMPLAINT') AND "source_id" IS NOT NULL)),
    CONSTRAINT "training_needs_subject_check" CHECK (length("subject") BETWEEN 1 AND 160)
);
CREATE INDEX "training_needs_account_id_status_idx" ON "training_needs"("account_id", "status");
CREATE INDEX "training_needs_account_id_branch_id_idx" ON "training_needs"("account_id", "branch_id");
CREATE INDEX "training_needs_source_id_idx" ON "training_needs"("source_id");
ALTER TABLE "training_needs" ADD CONSTRAINT "training_needs_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "training_needs" ADD CONSTRAINT "training_needs_membership_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE SET NULL ("membership_id") ON UPDATE CASCADE;
ALTER TABLE "training_needs" ADD CONSTRAINT "training_needs_branch_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE SET NULL ("branch_id") ON UPDATE CASCADE;
ALTER TABLE "training_needs" ADD CONSTRAINT "training_needs_course_fkey" FOREIGN KEY ("account_id", "course_id") REFERENCES "training_courses"("account_id", "id") ON DELETE SET NULL ("course_id") ON UPDATE CASCADE;
ALTER TABLE "training_needs" ADD CONSTRAINT "training_needs_session_fkey" FOREIGN KEY ("account_id", "session_id") REFERENCES "training_sessions"("account_id", "id") ON DELETE SET NULL ("session_id") ON UPDATE CASCADE;

ALTER TABLE "training_sessions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "training_sessions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "training_sessions" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "training_session_attendees" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "training_session_attendees" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "training_session_attendees" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE "training_needs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "training_needs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "training_needs" USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
