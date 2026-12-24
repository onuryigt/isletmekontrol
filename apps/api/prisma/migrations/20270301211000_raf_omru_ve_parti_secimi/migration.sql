-- Üründe raf ömrü, sevkte en az gün, uyarı günü ve fiyat sapma sınırı; transfer satırında elle seçilen parti.
-- Yalnız ekler: önceki sürüm açıkken satış ve stok hareketi yazılmaya devam eder.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE stock_products, stock_lots, stock_transfer_lines IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Stok tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE stock_products
  ADD COLUMN shelf_life_days integer CONSTRAINT stock_products_shelf_life_days_check CHECK (shelf_life_days BETWEEN 1 AND 3650),
  ADD COLUMN min_ship_days integer CONSTRAINT stock_products_min_ship_days_check CHECK (min_ship_days BETWEEN 0 AND 3650),
  ADD COLUMN expiry_warn_days integer CONSTRAINT stock_products_expiry_warn_days_check CHECK (expiry_warn_days BETWEEN 1 AND 365),
  -- 0: bu üründe fiyat sapması sorulmaz.
  ADD COLUMN price_deviation_pct integer CONSTRAINT stock_products_price_deviation_pct_check CHECK (price_deviation_pct BETWEEN 0 AND 500);

-- Son kullanma günü raf ömründen hesaplandı; etiketten yazılan gün bunun yerine geçer.
ALTER TABLE stock_lots ADD COLUMN expiry_computed boolean NOT NULL DEFAULT false;

ALTER TABLE stock_transfer_lines ADD COLUMN lot_id uuid;
