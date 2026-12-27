-- Masadaki kadın, erkek ve çocuk sayısı: {women, men, children}. Girilmediyse boştur; toplam `guest_count` sütunundadır.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir. Satış bu sırada durmaz.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_tickets IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Gereken tablolar kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE "pos_tickets" ADD COLUMN "guest_mix" JSONB;
