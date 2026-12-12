-- 31. aşama: tekrarlı görevler ve fotoğraflı tamamlama.
-- Not: Kural silinince ondan üretilmiş görevler kalır, yalnızca recurrence_id
-- boşalır. Kuralın atandığı kişi hesaptan çıkarılınca yalnızca assignee_id
-- boşalır (görevlerdeki gibi; Prisma şemasında NoAction görünür).

-- CreateEnum
CREATE TYPE "TaskRecurrenceFrequency" AS ENUM ('DAILY', 'WEEKDAYS', 'WEEKLY');

-- AlterTable
ALTER TABLE "tasks" ADD COLUMN     "occurrence_date" DATE,
ADD COLUMN     "photo_required" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "recurrence_id" UUID;

-- CreateTable
CREATE TABLE "task_recurrences" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "assignee_id" UUID,
    "title" TEXT NOT NULL,
    "description" TEXT,
    "checklist" JSONB NOT NULL DEFAULT '[]',
    "photo_required" BOOLEAN NOT NULL DEFAULT false,
    "frequency" "TaskRecurrenceFrequency" NOT NULL,
    "weekdays" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
    "due_time" TEXT,
    "starts_on" DATE NOT NULL,
    "ends_on" DATE,
    "paused_at" TIMESTAMP(3),
    "last_generated_on" DATE,
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "task_recurrences_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "task_recurrences_weekdays_check" CHECK ("weekdays" <@ ARRAY[1,2,3,4,5,6,7]),
    CONSTRAINT "task_recurrences_due_time_check" CHECK ("due_time" IS NULL OR "due_time" ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
    CONSTRAINT "task_recurrences_range_check" CHECK ("ends_on" IS NULL OR "ends_on" >= "starts_on")
);

-- CreateTable
CREATE TABLE "task_photos" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "storage_key" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "uploaded_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "task_photos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "task_recurrences_account_id_idx" ON "task_recurrences"("account_id");

-- CreateIndex
CREATE INDEX "task_recurrences_branch_id_idx" ON "task_recurrences"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "task_recurrences_account_id_id_key" ON "task_recurrences"("account_id", "id");

-- CreateIndex
CREATE INDEX "task_photos_account_id_idx" ON "task_photos"("account_id");

-- CreateIndex
CREATE INDEX "task_photos_task_id_idx" ON "task_photos"("task_id");

-- CreateIndex
CREATE UNIQUE INDEX "tasks_account_id_id_key" ON "tasks"("account_id", "id");

-- CreateIndex
CREATE UNIQUE INDEX "tasks_recurrence_id_occurrence_date_key" ON "tasks"("recurrence_id", "occurrence_date");

-- AddForeignKey
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_account_id_recurrence_id_fkey" FOREIGN KEY ("account_id", "recurrence_id") REFERENCES "task_recurrences"("account_id", "id") ON DELETE SET NULL ("recurrence_id") ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_recurrences" ADD CONSTRAINT "task_recurrences_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_recurrences" ADD CONSTRAINT "task_recurrences_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_recurrences" ADD CONSTRAINT "task_recurrences_account_id_assignee_id_fkey" FOREIGN KEY ("account_id", "assignee_id") REFERENCES "memberships"("account_id", "id") ON DELETE SET NULL ("assignee_id") ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_photos" ADD CONSTRAINT "task_photos_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "task_photos" ADD CONSTRAINT "task_photos_account_id_task_id_fkey" FOREIGN KEY ("account_id", "task_id") REFERENCES "tasks"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "task_recurrences" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "task_recurrences" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "task_recurrences"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "task_photos" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "task_photos" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "task_photos"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Zamanlayıcı için: çalışan (durdurulmamış) tekrar kuralı olan, kullanımda
-- (deneme ya da etkin) hesaplar. Salt okunur ya da askıdaki hesaplara yeni
-- görev üretilmez. Yalnızca hesap kimliklerini verir; görevler her hesabın
-- kendi bağlamında (satır düzeyi güvenlik altında) üretilir.
CREATE FUNCTION task_recurrence_account_ids()
  RETURNS SETOF uuid
  LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS
  $$
    SELECT DISTINCT r."account_id" FROM "task_recurrences" r
    JOIN "accounts" a ON a."id" = r."account_id"
    WHERE r."paused_at" IS NULL AND a."status" IN ('TRIAL', 'ACTIVE')
  $$;
REVOKE ALL ON FUNCTION task_recurrence_account_ids() FROM PUBLIC;
