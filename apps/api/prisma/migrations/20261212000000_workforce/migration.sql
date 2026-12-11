-- 3. aşama: parola sıfırlama ve personel işlevleri (vardiya, giriş-çıkış,
-- görev, izin). Yeni hesap tablolarının hepsi satır düzeyi güvenlik altındadır.
-- Not: Görevin atandığı kişi hesaptan çıkarılınca yalnızca assignee_id
-- boşalır (görev şubede kalır); bunu Prisma şeması ifade edemediği için
-- yabancı anahtar elle yazıldı.

-- CreateEnum
CREATE TYPE "AttendanceSource" AS ENUM ('SELF', 'MANAGER');

-- CreateEnum
CREATE TYPE "TaskStatus" AS ENUM ('OPEN', 'DONE');

-- CreateEnum
CREATE TYPE "LeaveType" AS ENUM ('ANNUAL', 'SICK', 'EXCUSE', 'UNPAID', 'OTHER');

-- CreateEnum
CREATE TYPE "LeaveStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CANCELLED');

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "password_changed_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "password_reset_tokens" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "secret_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_reset_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shifts" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shifts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_records" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "clock_in_at" TIMESTAMP(3) NOT NULL,
    "clock_out_at" TIMESTAMP(3),
    "clock_in_lat" DOUBLE PRECISION,
    "clock_in_lng" DOUBLE PRECISION,
    "clock_in_distance_m" INTEGER,
    "clock_out_lat" DOUBLE PRECISION,
    "clock_out_lng" DOUBLE PRECISION,
    "clock_out_distance_m" INTEGER,
    "source" "AttendanceSource" NOT NULL DEFAULT 'SELF',
    "note" TEXT,
    "edited_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_records_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tasks" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "assignee_id" UUID,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "checklist" JSONB NOT NULL DEFAULT '[]',
    "due_at" TIMESTAMP(3),
    "status" "TaskStatus" NOT NULL DEFAULT 'OPEN',
    "completed_at" TIMESTAMP(3),
    "completed_by_id" UUID,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "leave_requests" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "type" "LeaveType" NOT NULL,
    "start_date" DATE NOT NULL,
    "end_date" DATE NOT NULL,
    "note" TEXT,
    "status" "LeaveStatus" NOT NULL DEFAULT 'PENDING',
    "decided_by_id" UUID,
    "decided_at" TIMESTAMP(3),
    "decision_note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "leave_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "password_reset_tokens_user_id_idx" ON "password_reset_tokens"("user_id");

-- CreateIndex
CREATE INDEX "shifts_account_id_idx" ON "shifts"("account_id");

-- CreateIndex
CREATE INDEX "shifts_branch_id_starts_at_idx" ON "shifts"("branch_id", "starts_at");

-- CreateIndex
CREATE INDEX "shifts_membership_id_starts_at_idx" ON "shifts"("membership_id", "starts_at");

-- CreateIndex
CREATE INDEX "attendance_records_account_id_idx" ON "attendance_records"("account_id");

-- CreateIndex
CREATE INDEX "attendance_records_branch_id_clock_in_at_idx" ON "attendance_records"("branch_id", "clock_in_at");

-- CreateIndex
CREATE INDEX "attendance_records_membership_id_clock_in_at_idx" ON "attendance_records"("membership_id", "clock_in_at");

-- CreateIndex
CREATE INDEX "tasks_account_id_idx" ON "tasks"("account_id");

-- CreateIndex
CREATE INDEX "tasks_branch_id_status_idx" ON "tasks"("branch_id", "status");

-- CreateIndex
CREATE INDEX "tasks_assignee_id_idx" ON "tasks"("assignee_id");

-- CreateIndex
CREATE INDEX "leave_requests_account_id_idx" ON "leave_requests"("account_id");

-- CreateIndex
CREATE INDEX "leave_requests_membership_id_start_date_idx" ON "leave_requests"("membership_id", "start_date");

-- AddForeignKey
ALTER TABLE "password_reset_tokens" ADD CONSTRAINT "password_reset_tokens_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_account_id_assignee_id_fkey" FOREIGN KEY ("account_id", "assignee_id") REFERENCES "memberships"("account_id", "id") ON DELETE SET NULL ("assignee_id") ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_requests_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Kişi başına aynı anda en fazla bir açık giriş kaydı.
CREATE UNIQUE INDEX "attendance_records_one_open_per_member"
  ON "attendance_records"("membership_id") WHERE "clock_out_at" IS NULL;

-- Tutarlılık kuralları.
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_time_order" CHECK ("ends_at" > "starts_at");
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_time_order"
  CHECK ("clock_out_at" IS NULL OR "clock_out_at" >= "clock_in_at");
ALTER TABLE "leave_requests" ADD CONSTRAINT "leave_date_order" CHECK ("end_date" >= "start_date");

-- Hesap ayrımı (bkz. ilk migration).
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['shifts', 'attendance_records', 'tasks', 'leave_requests'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id())',
      t
    );
  END LOOP;
END $$;
