-- Kardo üstünlük turu (son tur, üretim): operasyon rotası.
-- Reçeteye sıralı adımlar (ad, hat, sefer başına süre, hazırlık süresi); iş emrinde adım ilerletme.
-- Ayrıca iş emri olay günlüğü veritabanında değiştirilemez yapılır (UPDATE engeli).

-- Reçete adımları (yarı mamul reçetesi). Hat boşsa adım iş emrinin/plan kaleminin hattında yapılır.
CREATE TABLE "stock_recipe_steps" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "recipe_id" UUID NOT NULL,
    "step_no" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "line_id" UUID,
    "minutes" INTEGER NOT NULL,
    "setup_minutes" INTEGER NOT NULL DEFAULT 0,
    "note" TEXT,
    CONSTRAINT "stock_recipe_steps_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "stock_recipe_steps_step_no_check" CHECK ("step_no" >= 1 AND "step_no" <= 30),
    CONSTRAINT "stock_recipe_steps_minutes_check" CHECK ("minutes" > 0 AND "minutes" <= 10080),
    CONSTRAINT "stock_recipe_steps_setup_check" CHECK ("setup_minutes" >= 0 AND "setup_minutes" <= 1440)
);
CREATE UNIQUE INDEX "stock_recipe_steps_account_id_id_key" ON "stock_recipe_steps"("account_id", "id");
CREATE UNIQUE INDEX "stock_recipe_steps_recipe_id_step_no_key" ON "stock_recipe_steps"("recipe_id", "step_no");
CREATE INDEX "stock_recipe_steps_account_id_idx" ON "stock_recipe_steps"("account_id");
CREATE INDEX "stock_recipe_steps_line_id_idx" ON "stock_recipe_steps"("line_id");
ALTER TABLE "stock_recipe_steps" ADD CONSTRAINT "stock_recipe_steps_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_recipe_steps" ADD CONSTRAINT "stock_recipe_steps_recipe_fkey" FOREIGN KEY ("account_id", "recipe_id") REFERENCES "stock_recipes"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "stock_recipe_steps" ADD CONSTRAINT "stock_recipe_steps_line_fkey" FOREIGN KEY ("account_id", "line_id") REFERENCES "production_lines"("account_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- Sürüm önerisi adımları da taşıyabilir (null: sürüm adımları değiştirmiyor).
ALTER TABLE "stock_recipe_versions" ADD COLUMN "steps" JSONB;

-- İş emri adımları: iş emri açılırken reçetenin adımları kopyalanır.
CREATE TABLE "production_work_order_steps" (
    "id" UUID NOT NULL,
    "account_id" UUID NOT NULL,
    "work_order_id" UUID NOT NULL,
    "step_no" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "line_id" UUID,
    "planned_minutes" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "started_at" TIMESTAMP(3),
    "finished_at" TIMESTAMP(3),
    "actual_minutes" INTEGER,
    "by_name" TEXT,
    "note" TEXT,
    CONSTRAINT "production_work_order_steps_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "production_work_order_steps_status_check" CHECK ("status" IN ('PENDING', 'IN_PROGRESS', 'DONE', 'SKIPPED')),
    CONSTRAINT "production_work_order_steps_minutes_check" CHECK ("planned_minutes" >= 0 AND ("actual_minutes" IS NULL OR "actual_minutes" >= 0))
);
CREATE UNIQUE INDEX "production_work_order_steps_account_id_id_key" ON "production_work_order_steps"("account_id", "id");
CREATE UNIQUE INDEX "production_work_order_steps_work_order_id_step_no_key" ON "production_work_order_steps"("work_order_id", "step_no");
CREATE INDEX "production_work_order_steps_account_id_idx" ON "production_work_order_steps"("account_id");
ALTER TABLE "production_work_order_steps" ADD CONSTRAINT "production_work_order_steps_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "production_work_order_steps" ADD CONSTRAINT "production_work_order_steps_wo_fkey" FOREIGN KEY ("account_id", "work_order_id") REFERENCES "production_work_orders"("account_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "production_work_order_steps" ADD CONSTRAINT "production_work_order_steps_line_fkey" FOREIGN KEY ("account_id", "line_id") REFERENCES "production_lines"("account_id", "id") ON DELETE NO ACTION ON UPDATE CASCADE;

-- Olay türlerine adım olayları eklenir.
ALTER TABLE "production_work_order_events" DROP CONSTRAINT "production_work_order_events_type_check";
ALTER TABLE "production_work_order_events" ADD CONSTRAINT "production_work_order_events_type_check" CHECK ("type" IN ('CREATE', 'START', 'RECORD', 'STOP', 'COMPLETE', 'REVERSE', 'CANCEL', 'STEP_START', 'STEP_DONE', 'STEP_SKIP'));

-- Olay günlüğü yalnız eklenir: satır değiştirilemez (silme yalnız iş emri/hesap silinince zincirleme).
CREATE OR REPLACE FUNCTION production_events_no_update() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'production_work_order_events satırları değiştirilemez' USING ERRCODE = 'P0001';
END;
$$ LANGUAGE plpgsql;
CREATE TRIGGER production_work_order_events_no_update
  BEFORE UPDATE ON "production_work_order_events"
  FOR EACH ROW EXECUTE FUNCTION production_events_no_update();

-- Hesap ayrımı.
ALTER TABLE "stock_recipe_steps" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "stock_recipe_steps" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "stock_recipe_steps"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

ALTER TABLE "production_work_order_steps" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "production_work_order_steps" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "production_work_order_steps"
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());
