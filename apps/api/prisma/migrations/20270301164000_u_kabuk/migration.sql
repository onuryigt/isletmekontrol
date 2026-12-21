-- Üstünlük turu (kabuk): bildirim türüne göre sessize alma ve API anahtarı başına günlük istek tavanı.

-- Kişinin tür bazında sessize aldığı bildirimler: {"TASK_ASSIGNED": "2027-03-10T00:00:00.000Z" | null}.
-- Değer null ise süresiz, tarih ise o ana kadar sessiz. Hesap kategorisi sessize alınamaz (uygulamada zorlanır).
ALTER TABLE "notification_preferences" ADD COLUMN "muted_kinds" JSONB NOT NULL DEFAULT '{}';

-- API anahtarı başına günlük (İstanbul günü) kabul edilen istek tavanı. Boş: tavan yok.
ALTER TABLE "api_keys" ADD COLUMN "daily_limit" INTEGER;
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_daily_limit_check" CHECK ("daily_limit" IS NULL OR ("daily_limit" >= 1 AND "daily_limit" <= 10000000));
