-- Dış asistan bağlantısında bütün veri grupları yalnız açıkça seçilir.
-- true: hepsi seçildi; false: yalnız "categories" (boşsa hiçbiri). NULL: bu seçim yokken
-- açılmış bağlantı; bugünkü yetkisini korur (boş "categories" hepsi demektir).
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE ai_connections IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Asistan bağlantıları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE ai_connections ADD COLUMN all_categories boolean;
