-- Boyun çarpanı (binde): 1500 = 1,5 porsiyon. Boşsa boy bugünkü gibi yalnız fark ekler.
-- Kilit kısa beklenir, denetim var olan satırları okumaz (NOT VALID).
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
  RAISE EXCEPTION 'Seçenekler kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;


ALTER TABLE pos_options ADD COLUMN multiplier_milli integer;
ALTER TABLE pos_options ADD CONSTRAINT pos_options_multiplier_check CHECK (multiplier_milli BETWEEN 1 AND 20000) NOT VALID;
