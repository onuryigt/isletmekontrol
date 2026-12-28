-- Stok kartında besin değeri ve teslimde miktar sapma sınırı. İkisi de boş gelir; önceki sürüm bu sütunları bilmez.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE stock_products IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Stok kartı tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE stock_products
  ADD COLUMN quantity_deviation_pct integer,
  ADD COLUMN nutrition jsonb,
  ADD CONSTRAINT stock_products_quantity_deviation_check CHECK (quantity_deviation_pct BETWEEN 0 AND 500) NOT VALID,
  ADD CONSTRAINT stock_products_nutrition_check CHECK (jsonb_typeof(nutrition) = 'object') NOT VALID;
