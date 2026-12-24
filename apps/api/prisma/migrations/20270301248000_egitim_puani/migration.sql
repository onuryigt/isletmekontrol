-- Yüz yüze eğitimde katılana puan, gelmeyene "katılmadı" (bildirim-mobil-34). Yalnız ekler; eski satırlar değişmez.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE training_session_attendees IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Eğitim katılımcıları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE training_session_attendees
  ADD COLUMN score integer CONSTRAINT training_session_attendees_score_check CHECK (score BETWEEN 0 AND 100),
  ADD COLUMN absent_at timestamp(3);
