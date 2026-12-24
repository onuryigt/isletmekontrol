-- Transfer satırının fiyatı nereden geldi; elle değiştirildiyse önerilen fiyat ve indirim. Eski satırda boş kalır. Yalnız ekler.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE stock_transfer_lines IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Transfer satırları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE stock_transfer_lines
  ADD COLUMN price_source text,
  ADD COLUMN suggested_price numeric(18,6),
  ADD COLUMN suggested_discount_bp integer,
  ADD CONSTRAINT stock_transfer_lines_price_source_check CHECK (price_source IN ('RULE', 'CARD', 'COST', 'MANUAL')) NOT VALID;
