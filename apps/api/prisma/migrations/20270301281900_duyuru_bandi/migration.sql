-- Yenilik notu, süresi bitene kadar panelin üstünde duyuru bandı olarak görünebilir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE release_notes IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Yenilik tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE release_notes
  ADD COLUMN banner TEXT,
  ADD COLUMN banner_until TIMESTAMP(3),
  ADD CONSTRAINT release_notes_banner_check CHECK ((banner IS NULL) = (banner_until IS NULL) AND (banner IS NULL OR banner IN ('INFO', 'WARNING', 'ERROR', 'SUCCESS')));
