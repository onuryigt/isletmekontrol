-- Kardo üstünlük turu (son tur, üretim): adımın gerçek süresinden iş emrinin durduğu süre düşülür.
-- actual_minutes artık çalışılan süredir; paused_minutes düşülen duraklama süresidir.
ALTER TABLE "production_work_order_steps" ADD COLUMN "paused_minutes" INTEGER;
ALTER TABLE "production_work_order_steps" ADD CONSTRAINT "production_work_order_steps_paused_check" CHECK ("paused_minutes" IS NULL OR "paused_minutes" >= 0);
