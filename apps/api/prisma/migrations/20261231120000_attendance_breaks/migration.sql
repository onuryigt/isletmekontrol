-- 29. aşama: mola türleri ve molalar.
-- CreateTable
CREATE TABLE "break_types" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "business_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "paid" BOOLEAN NOT NULL DEFAULT false,
    "max_minutes" INTEGER,
    "archived_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "break_types_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "attendance_breaks" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "attendance_record_id" UUID NOT NULL,
    "membership_id" UUID NOT NULL,
    "break_type_id" UUID,
    "started_at" TIMESTAMP(3) NOT NULL,
    "ended_at" TIMESTAMP(3),
    "paid" BOOLEAN NOT NULL DEFAULT false,
    "limit_minutes" INTEGER NOT NULL,
    "source" "AttendanceSource" NOT NULL DEFAULT 'SELF',
    "edited_by_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "attendance_breaks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "break_types_account_id_idx" ON "break_types"("account_id");

-- CreateIndex
CREATE INDEX "break_types_business_id_idx" ON "break_types"("business_id");

-- CreateIndex
CREATE UNIQUE INDEX "break_types_account_id_id_key" ON "break_types"("account_id", "id");

-- CreateIndex
CREATE INDEX "attendance_breaks_account_id_idx" ON "attendance_breaks"("account_id");

-- CreateIndex
CREATE INDEX "attendance_breaks_attendance_record_id_idx" ON "attendance_breaks"("attendance_record_id");

-- CreateIndex
CREATE INDEX "attendance_breaks_membership_id_started_at_idx" ON "attendance_breaks"("membership_id", "started_at");

-- AddForeignKey
ALTER TABLE "break_types" ADD CONSTRAINT "break_types_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "break_types" ADD CONSTRAINT "break_types_account_id_business_id_fkey" FOREIGN KEY ("account_id", "business_id") REFERENCES "businesses"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_breaks" ADD CONSTRAINT "attendance_breaks_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_breaks" ADD CONSTRAINT "attendance_breaks_attendance_record_id_fkey" FOREIGN KEY ("attendance_record_id") REFERENCES "attendance_records"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_breaks" ADD CONSTRAINT "attendance_breaks_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendance_breaks" ADD CONSTRAINT "attendance_breaks_break_type_id_fkey" FOREIGN KEY ("break_type_id") REFERENCES "break_types"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Mola, girişin içinde ve pozitif süreli.
ALTER TABLE "attendance_breaks" ADD CONSTRAINT "attendance_breaks_time_check"
  CHECK ("ended_at" IS NULL OR "ended_at" > "started_at");
ALTER TABLE "attendance_breaks" ADD CONSTRAINT "attendance_breaks_limit_check"
  CHECK ("limit_minutes" BETWEEN 1 AND 600);
ALTER TABLE "break_types" ADD CONSTRAINT "break_types_max_minutes_check"
  CHECK ("max_minutes" IS NULL OR "max_minutes" BETWEEN 1 AND 600);

-- Bir kişinin aynı anda tek açık molası olur.
CREATE UNIQUE INDEX "attendance_breaks_one_open_per_member"
  ON "attendance_breaks"("membership_id") WHERE "ended_at" IS NULL;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "break_types" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "break_types" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "break_types"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "attendance_breaks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attendance_breaks" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "attendance_breaks"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
