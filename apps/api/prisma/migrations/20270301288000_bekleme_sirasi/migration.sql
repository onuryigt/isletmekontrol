-- Bekleme listesinden gelen kayıt işaretlenir: misafirin sıra sayfası masası verildikten sonra da açılır.
-- Şube isterse kapıdaki misafir listeye karekodla kendisi girer; kapalı gelir.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_reservations, pos_reservation_pages IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Rezervasyon tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_reservations ADD COLUMN queued BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE pos_reservation_pages ADD COLUMN queue BOOLEAN NOT NULL DEFAULT false;
