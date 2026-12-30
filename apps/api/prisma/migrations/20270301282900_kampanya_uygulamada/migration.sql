-- Kampanyanın müşteri uygulamasındaki görünümü. Hepsi boş ya da kapalı açılır; eski sürüm onları görmeden çalışır.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir, açık satış uzun süre beklemez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_promotions IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Kampanya tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_promotions
  ADD COLUMN app_hidden boolean NOT NULL DEFAULT false,
  ADD COLUMN app_featured boolean NOT NULL DEFAULT false,
  ADD COLUMN app_pin integer,
  ADD COLUMN app_text text,
  ADD COLUMN app_image_url text;
