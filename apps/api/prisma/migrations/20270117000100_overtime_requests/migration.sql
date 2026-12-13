-- 41. aşama (2, 3, 5): fazla mesai kayıtları, mesai düzeltme geçmişi,
-- kısa ömürlü operasyon talepleri ve sayısal kod deneme kilidi.

CREATE TYPE "OvertimeStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');
CREATE TYPE "CorrectionStatus" AS ENUM ('APPLIED', 'PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');
CREATE TYPE "OperationalRequestKind" AS ENUM ('BREAK_EXTENSION', 'EXTRA_BREAK', 'EARLY_LEAVE', 'LATE_EXCUSE');
CREATE TYPE "OperationalRequestStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'EXPIRED', 'CANCELLED');

-- İkinci onay: çalışanın onayladığı durum (EARLY_IN, LATE_OUT, EARLY_OUT).
ALTER TABLE "attendance_records" ADD COLUMN "clock_in_confirm" TEXT;
ALTER TABLE "attendance_records" ADD COLUMN "clock_out_confirm" TEXT;

CREATE TABLE "overtime_records" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "attendance_record_id" UUID,
    "work_date" DATE NOT NULL,
    "planned_end_at" TIMESTAMP(3),
    "declared_minutes" INTEGER NOT NULL,
    "approved_minutes" INTEGER,
    "status" "OvertimeStatus" NOT NULL DEFAULT 'PENDING',
    "source" TEXT NOT NULL DEFAULT 'CLOCK_OUT',
    "note" TEXT,
    "decision_note" TEXT,
    "created_by_id" UUID,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "overtime_records_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "overtime_records_declared_check" CHECK ("declared_minutes" BETWEEN 1 AND 960),
    CONSTRAINT "overtime_records_approved_check" CHECK ("approved_minutes" IS NULL OR "approved_minutes" BETWEEN 0 AND 960),
    CONSTRAINT "overtime_records_source_check" CHECK ("source" IN ('CLOCK_OUT', 'SELF', 'MANAGER'))
);
CREATE INDEX "overtime_records_account_id_idx" ON "overtime_records"("account_id");
CREATE INDEX "overtime_records_branch_id_work_date_idx" ON "overtime_records"("branch_id", "work_date");
CREATE INDEX "overtime_records_membership_id_work_date_idx" ON "overtime_records"("membership_id", "work_date");
CREATE UNIQUE INDEX "overtime_records_attendance_record_id_key" ON "overtime_records"("attendance_record_id") WHERE "status" <> 'CANCELLED';
ALTER TABLE "overtime_records" ADD CONSTRAINT "overtime_records_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "overtime_records" ADD CONSTRAINT "overtime_records_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "overtime_records" ADD CONSTRAINT "overtime_records_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "overtime_records" ADD CONSTRAINT "overtime_records_attendance_record_id_fkey" FOREIGN KEY ("attendance_record_id") REFERENCES "attendance_records"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "attendance_corrections" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "attendance_record_id" UUID,
    "kind" TEXT NOT NULL,
    "status" "CorrectionStatus" NOT NULL DEFAULT 'APPLIED',
    "old_values" JSONB,
    "new_values" JSONB,
    "reason" TEXT NOT NULL,
    "requested_by_id" UUID,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMP(3),
    "decision_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_corrections_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "attendance_corrections_kind_check" CHECK ("kind" IN ('CREATE', 'UPDATE', 'DELETE')),
    CONSTRAINT "attendance_corrections_reason_check" CHECK (length(btrim("reason")) >= 3)
);
CREATE INDEX "attendance_corrections_account_id_idx" ON "attendance_corrections"("account_id");
CREATE INDEX "attendance_corrections_record_idx" ON "attendance_corrections"("attendance_record_id");
CREATE INDEX "attendance_corrections_branch_status_idx" ON "attendance_corrections"("branch_id", "status");
CREATE INDEX "attendance_corrections_membership_idx" ON "attendance_corrections"("membership_id", "created_at");
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "attendance_corrections" ADD CONSTRAINT "attendance_corrections_attendance_record_id_fkey" FOREIGN KEY ("attendance_record_id") REFERENCES "attendance_records"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "operational_requests" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "kind" "OperationalRequestKind" NOT NULL,
    "status" "OperationalRequestStatus" NOT NULL DEFAULT 'PENDING',
    "work_date" DATE NOT NULL,
    "minutes" INTEGER,
    "granted_minutes" INTEGER,
    "attendance_record_id" UUID,
    "shift_id" UUID,
    "note" TEXT,
    "decision_note" TEXT,
    "decided_by_id" UUID,
    "decided_at" TIMESTAMP(3),
    "expires_at" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "operational_requests_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "operational_requests_minutes_check" CHECK ("minutes" IS NULL OR "minutes" BETWEEN 1 AND 480),
    CONSTRAINT "operational_requests_granted_check" CHECK ("granted_minutes" IS NULL OR "granted_minutes" BETWEEN 0 AND 480)
);
CREATE INDEX "operational_requests_account_id_idx" ON "operational_requests"("account_id");
CREATE INDEX "operational_requests_branch_status_idx" ON "operational_requests"("branch_id", "status");
CREATE INDEX "operational_requests_membership_date_idx" ON "operational_requests"("membership_id", "work_date");
ALTER TABLE "operational_requests" ADD CONSTRAINT "operational_requests_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "operational_requests" ADD CONSTRAINT "operational_requests_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "operational_requests" ADD CONSTRAINT "operational_requests_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "attendance_code_locks" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "failed_count" INTEGER NOT NULL DEFAULT 0,
    "window_started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "locked_until" TIMESTAMP(3),
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_code_locks_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "attendance_code_locks_account_id_idx" ON "attendance_code_locks"("account_id");
CREATE UNIQUE INDEX "attendance_code_locks_membership_id_key" ON "attendance_code_locks"("membership_id");
ALTER TABLE "attendance_code_locks" ADD CONSTRAINT "attendance_code_locks_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "attendance_code_locks" ADD CONSTRAINT "attendance_code_locks_membership_id_fkey" FOREIGN KEY ("membership_id") REFERENCES "memberships"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "overtime_records" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "overtime_records" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "overtime_records"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "attendance_corrections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_corrections" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "attendance_corrections"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "operational_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "operational_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "operational_requests"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "attendance_code_locks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_code_locks" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "attendance_code_locks"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
