-- Rezervasyon misafirinin ziyaret sonrası puanı ve yorumu. Üç boş sütun; eski sürüm okumaz.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_reservations IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Rezervasyon tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_reservations
  ADD COLUMN review_stars SMALLINT CONSTRAINT pos_reservations_review_check CHECK (review_stars BETWEEN 1 AND 5),
  ADD COLUMN review_comment TEXT,
  ADD COLUMN reviewed_at TIMESTAMP(3);
