-- 43. aşama: görevleri derinleştirme.
-- Planlama tipleri (ayın günleri, günlük çoklu), hedef (ekip / bireysel / rol),
-- açıklama zorunlu ve acil görev, madde düzeyinde fotoğraf, şablon kitaplığı
-- ve madde havuzu, yönetici değerlendirmesi.

CREATE TYPE "TaskTargetKind" AS ENUM ('TEAM', 'PERSON', 'ROLE');
ALTER TYPE "TaskRecurrenceFrequency" ADD VALUE 'MONTHLY';
ALTER TYPE "TaskRecurrenceFrequency" ADD VALUE 'MULTI_DAILY';

-- Görevler
ALTER TABLE "tasks"
  ADD COLUMN "occurrence_key" TEXT,
  ADD COLUMN "target_kind" "TaskTargetKind" NOT NULL DEFAULT 'TEAM',
  ADD COLUMN "role_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  ADD COLUMN "note_required" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "urgent" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "completion_note" TEXT,
  ADD COLUMN "group_id" UUID,
  ADD COLUMN "template_id" UUID,
  ADD COLUMN "rating" INTEGER,
  ADD COLUMN "review_comment" TEXT,
  ADD COLUMN "reviewed_by_id" UUID,
  ADD COLUMN "reviewed_at" TIMESTAMP(3),
  ADD COLUMN "last_reminded_at" TIMESTAMP(3),
  ADD CONSTRAINT "tasks_rating_check" CHECK ("rating" IS NULL OR "rating" BETWEEN 1 AND 5);

UPDATE "tasks" SET "target_kind" = 'PERSON' WHERE "assignee_id" IS NOT NULL;

-- Tekrar kuralları
ALTER TABLE "task_recurrences"
  ADD COLUMN "month_days" INTEGER[] NOT NULL DEFAULT ARRAY[]::INTEGER[],
  ADD COLUMN "times" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "target_kind" "TaskTargetKind" NOT NULL DEFAULT 'TEAM',
  ADD COLUMN "assignee_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  ADD COLUMN "role_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  ADD COLUMN "silent_ids" UUID[] NOT NULL DEFAULT ARRAY[]::UUID[],
  ADD COLUMN "note_required" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "urgent" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "template_id" UUID,
  ADD COLUMN "archived_at" TIMESTAMP(3);

-- Var olan kişiye özel kurallar: hedef bireysel olur. Bu kurallar bugüne kadar
-- görev açılırken bildirim göndermiyordu; davranış değişmesin diye kişi
-- "bildirim gitmeyecekler" listesine de yazılır.
UPDATE "task_recurrences"
   SET "target_kind" = 'PERSON', "assignee_ids" = ARRAY["assignee_id"], "silent_ids" = ARRAY["assignee_id"]
 WHERE "assignee_id" IS NOT NULL;

-- Bir kural bir gün için birden çok görev açabilir (günlük çoklu, kişi başına):
-- tekillik artık "gün|sıra|kişi" anahtarıyla sağlanır.
UPDATE "tasks" t
   SET "occurrence_key" = to_char(t."occurrence_date", 'YYYY-MM-DD') || '|0|' || COALESCE(r."assignee_id"::text, '-')
  FROM "task_recurrences" r
 WHERE t."recurrence_id" = r."id" AND t."occurrence_date" IS NOT NULL;

DROP INDEX "tasks_recurrence_id_occurrence_date_key";
CREATE UNIQUE INDEX "tasks_recurrence_id_occurrence_key_key" ON "tasks"("recurrence_id", "occurrence_key");
CREATE INDEX "tasks_recurrence_id_occurrence_date_idx" ON "tasks"("recurrence_id", "occurrence_date");
CREATE INDEX "tasks_group_id_idx" ON "tasks"("group_id");

-- Fotoğraf bir kontrol listesi maddesine bağlanabilir.
ALTER TABLE "task_photos" ADD COLUMN "item_id" TEXT;

-- Şablon kitaplığı
CREATE TABLE "task_templates" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "items" JSONB NOT NULL DEFAULT '[]',
    "photo_required" BOOLEAN NOT NULL DEFAULT false,
    "note_required" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMP(3),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "task_templates_pkey" PRIMARY KEY ("id")
);

-- Madde havuzu
CREATE TABLE "task_pool_items" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "text" TEXT NOT NULL,
    "category" TEXT,
    "photo_required" BOOLEAN NOT NULL DEFAULT false,
    "archived_at" TIMESTAMP(3),
    "created_by_id" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "task_pool_items_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "task_templates_account_id_idx" ON "task_templates"("account_id");
CREATE UNIQUE INDEX "task_templates_account_id_id_key" ON "task_templates"("account_id", "id");
CREATE INDEX "task_pool_items_account_id_idx" ON "task_pool_items"("account_id");
CREATE UNIQUE INDEX "task_pool_items_account_id_id_key" ON "task_pool_items"("account_id", "id");

ALTER TABLE "task_templates" ADD CONSTRAINT "task_templates_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "task_pool_items" ADD CONSTRAINT "task_pool_items_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "task_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "task_templates" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "task_templates"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "task_pool_items" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "task_pool_items" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "task_pool_items"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
