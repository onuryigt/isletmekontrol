-- Seçeneğin ürününkinden farklı KDV oranı. Boşsa ürünün oranı geçer; bugünkü seçeneklerin hiçbiri değişmez.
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

ALTER TABLE pos_options ADD COLUMN tax_rate_bp integer;
ALTER TABLE pos_options ADD CONSTRAINT pos_options_tax_rate_check CHECK (tax_rate_bp BETWEEN 0 AND 10000) NOT VALID;
