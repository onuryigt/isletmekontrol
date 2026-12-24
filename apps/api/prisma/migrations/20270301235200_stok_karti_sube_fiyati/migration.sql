-- Ürün kartında şube fiyatı (stok birimi başına kuruş, KDV hariç) ve şube indirimi (on binde). Yalnız ekler.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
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
  RAISE EXCEPTION 'Stok ürünleri kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE stock_products
  ADD COLUMN branch_price numeric(18,6),
  ADD COLUMN branch_discount_bp integer,
  ADD CONSTRAINT stock_products_branch_price_check CHECK (branch_price >= 0 AND branch_discount_bp BETWEEN 0 AND 10000) NOT VALID;
