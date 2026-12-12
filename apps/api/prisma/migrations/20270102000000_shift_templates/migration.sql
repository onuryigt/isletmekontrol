-- 32. aşama: vardiya şablonları.
-- Not: Şablon satırında belirtilen kişi hesaptan çıkarılınca yalnızca
-- membership_id boşalır; satır açık vardiya satırına döner (Prisma şemasında
-- NoAction görünür, tekrarlı görevlerdeki gibi).

-- CreateTable
CREATE TABLE "shift_templates" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "branch_id" UUID NOT NULL,
    "name" TEXT NOT NULL,
    "note" TEXT,
    "created_by_id" UUID NOT NULL,
    "last_applied_week" DATE,
    "last_applied_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "shift_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "shift_template_slots" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "template_id" UUID NOT NULL,
    "weekday" INTEGER NOT NULL,
    "start_minute" INTEGER NOT NULL,
    "end_minute" INTEGER NOT NULL,
    "headcount" INTEGER NOT NULL DEFAULT 1,
    "label" TEXT,
    "membership_id" UUID,
    "position" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "shift_template_slots_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "shift_template_slots_weekday_check" CHECK ("weekday" BETWEEN 1 AND 7),
    CONSTRAINT "shift_template_slots_minutes_check" CHECK ("start_minute" BETWEEN 0 AND 1439 AND "end_minute" BETWEEN 0 AND 1440),
    CONSTRAINT "shift_template_slots_headcount_check" CHECK ("headcount" BETWEEN 1 AND 20)
);

-- CreateIndex
CREATE INDEX "shift_templates_account_id_idx" ON "shift_templates"("account_id");

-- CreateIndex
CREATE UNIQUE INDEX "shift_templates_branch_id_name_key" ON "shift_templates"("branch_id", "name");

-- CreateIndex
CREATE UNIQUE INDEX "shift_templates_account_id_id_key" ON "shift_templates"("account_id", "id");

-- CreateIndex
CREATE INDEX "shift_template_slots_account_id_idx" ON "shift_template_slots"("account_id");

-- CreateIndex
CREATE INDEX "shift_template_slots_template_id_idx" ON "shift_template_slots"("template_id");

-- AddForeignKey
ALTER TABLE "shift_templates" ADD CONSTRAINT "shift_templates_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_templates" ADD CONSTRAINT "shift_templates_account_id_branch_id_fkey" FOREIGN KEY ("account_id", "branch_id") REFERENCES "branches"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_template_slots" ADD CONSTRAINT "shift_template_slots_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_template_slots" ADD CONSTRAINT "shift_template_slots_account_id_template_id_fkey" FOREIGN KEY ("account_id", "template_id") REFERENCES "shift_templates"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_template_slots" ADD CONSTRAINT "shift_template_slots_account_id_membership_id_fkey" FOREIGN KEY ("account_id", "membership_id") REFERENCES "memberships"("account_id", "id") ON DELETE SET NULL ("membership_id") ON UPDATE CASCADE;

-- Hesap ayrımı (bkz. ilk migration).
ALTER TABLE "shift_templates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shift_templates" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "shift_templates"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "shift_template_slots" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "shift_template_slots" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "shift_template_slots"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
