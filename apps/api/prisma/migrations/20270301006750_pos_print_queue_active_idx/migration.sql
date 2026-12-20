-- Yazdırma kuyruğu zamanlayıcısı (2 sn'de bir) yalnız bekleyen işlere bakar:
-- `pos_print_queue_account_ids()` bütün tabloda durum süzer, `tickAccount`
-- hesabın işlerini durumla süzüp oluşturma sırasıyla okur. Bitmiş işler
-- (PRINTED, SKIPPED, sonu gelmiş FAILED) biriktikçe bu taramalar büyüyordu.
-- Kısmi indeks yalnız bekleyen satırları tutar; koşul fonksiyondakiyle aynıdır.
-- Yinelenebilir (IF NOT EXISTS). Geri almak için:
--   DROP INDEX IF EXISTS "pos_print_jobs_active_idx";
CREATE INDEX IF NOT EXISTS "pos_print_jobs_active_idx"
  ON "pos_print_jobs" ("account_id", "created_at", "id")
  WHERE "status" IN ('PENDING', 'DISPATCHED')
     OR ("status" = 'FAILED' AND "next_attempt_at" IS NOT NULL);
