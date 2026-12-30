-- Misafirin baktığı menü görünümü. menu_known kapalıysa kayıt menü yazılmadan öncedir ya da menü tanınmadı;
-- açık ve menu_id boşsa ana menüdür. Eski sürüm iki sütunu da okumaz.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_qr_visits IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'QR ziyaret tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_qr_visits
  ADD COLUMN menu_id uuid,
  ADD COLUMN menu_known boolean NOT NULL DEFAULT false;
