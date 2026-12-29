-- Seçeneğin fişte görünmesi ve görseli (docs/sozlesme/secenek-fis-tercihi.md): varsayılan bugünkü davranış, hepsi yazılır, görsel yok.
-- Kilit kısa beklenir; alınamazsa eldeki bırakılıp yeniden denenir, satış uzun süre beklemez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_options IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Seçenek tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_options
  ADD COLUMN print_bill boolean NOT NULL DEFAULT true,
  ADD COLUMN print_kitchen boolean NOT NULL DEFAULT true,
  ADD COLUMN image_key text;
