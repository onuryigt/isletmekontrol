-- 25. aşama: personel müsaitliği ve açık vardiyalar.
-- CreateEnum
CREATE TYPE "AvailabilityKind" AS ENUM ('AVAILABLE', 'UNAVAILABLE');

-- CreateEnum
CREATE TYPE "OpenShiftStatus" AS ENUM ('OPEN', 'FILLED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "OpenShiftApplicationStatus" AS ENUM ('APPLIED', 'SELECTED', 'NOT_SELECTED', 'WITHDRAWN');

-- CreateTable
CREATE TABLE "availability_slots" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "weekday" INTEGER,
    "date" DATE,
    "start_minute" INTEGER NOT NULL,
    "end_minute" INTEGER NOT NULL,
    "kind" "AvailabilityKind" NOT NULL,
    "note" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "availability_slots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "open_shifts" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "starts_at" TIMESTAMP(3) NOT NULL,
    "ends_at" TIMESTAMP(3) NOT NULL,
    "note" TEXT,
    "status" "OpenShiftStatus" NOT NULL DEFAULT 'OPEN',
    "created_by_id" UUID NOT NULL,
    "filled_shift_id" UUID,
    "filled_membership_id" UUID,
    "filled_at" TIMESTAMP(3),
    "cancelled_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "open_shifts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "open_shift_applications" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "open_shift_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "status" "OpenShiftApplicationStatus" NOT NULL DEFAULT 'APPLIED',
    "note" TEXT,
    "decided_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "open_shift_applications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "availability_slots_account_id_idx" ON "availability_slots"("account_id");

-- CreateIndex
CREATE INDEX "availability_slots_membership_id_weekday_idx" ON "availability_slots"("membership_id", "weekday");

-- CreateIndex
CREATE INDEX "availability_slots_membership_id_date_idx" ON "availability_slots"("membership_id", "date");

-- CreateIndex
CREATE UNIQUE INDEX "open_shifts_filled_shift_id_key" ON "open_shifts"("filled_shift_id");

-- CreateIndex
CREATE INDEX "open_shifts_account_id_idx" ON "open_shifts"("account_id");

-- CreateIndex
CREATE INDEX "open_shifts_branch_id_status_starts_at_idx" ON "open_shifts"("branch_id", "status", "starts_at");

-- CreateIndex
CREATE UNIQUE INDEX "open_shifts_account_id_id_key" ON "open_shifts"("account_id", "id");

-- CreateIndex
CREATE INDEX "open_shift_applications_account_id_idx" ON "open_shift_applications"("account_id");

-- CreateIndex
CREATE INDEX "open_shift_applications_membership_id_status_idx" ON "open_shift_applications"("membership_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "open_shift_applications_open_shift_id_membership_id_key" ON "open_shift_applications"("open_shift_id", "membership_id");

-- AddForeignKey
ALTER TABLE "availability_slots" ADD CONSTRAINT "availability_slots_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "availability_slots" ADD CONSTRAINT "availability_slots_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "open_shifts" ADD CONSTRAINT "open_shifts_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "open_shifts" ADD CONSTRAINT "open_shifts_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "open_shifts" ADD CONSTRAINT "open_shifts_filled_shift_id_fkey" FOREIGN KEY ("filled_shift_id") REFERENCES "shifts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "open_shifts" ADD CONSTRAINT "open_shifts_filled_membership_id_fkey" FOREIGN KEY ("filled_membership_id") REFERENCES "memberships"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "open_shift_applications" ADD CONSTRAINT "open_shift_applications_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "open_shift_applications" ADD CONSTRAINT "open_shift_applications_account_id_open_shift_id_fkey" FOREIGN KEY ("account_id", "open_shift_id") REFERENCES "open_shifts"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "open_shift_applications" ADD CONSTRAINT "open_shift_applications_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Müsaitlik kaydı ya haftalık (gün) ya tek seferlik (tarih) olur; saatler gün içinde.
ALTER TABLE "availability_slots" ADD CONSTRAINT "availability_slots_day_check"
  CHECK ((("weekday" IS NOT NULL) <> ("date" IS NOT NULL)) AND ("weekday" IS NULL OR "weekday" BETWEEN 1 AND 7));
ALTER TABLE "availability_slots" ADD CONSTRAINT "availability_slots_minutes_check"
  CHECK ("start_minute" >= 0 AND "end_minute" <= 1440 AND "start_minute" < "end_minute");

ALTER TABLE "open_shifts" ADD CONSTRAINT "open_shifts_time_check" CHECK ("ends_at" > "starts_at");

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "availability_slots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "availability_slots" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "availability_slots"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "open_shifts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "open_shifts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "open_shifts"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "open_shift_applications" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "open_shift_applications" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "open_shift_applications"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
