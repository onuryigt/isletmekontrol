-- Reçete satırında fire miktar olarak da girilir (satırın kendi birimiyle); transfer ayrı maliyet kalemidir.
-- Yalnız ekler. `base_quantity` brüt miktar olarak kalır; önceki sürüm onu okuduğu için stok ve maliyeti doğru hesaplar.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE stock_recipes, stock_recipe_lines IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Reçete tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE stock_recipe_lines
  ADD COLUMN waste_quantity numeric(18,4) NOT NULL DEFAULT 0 CONSTRAINT stock_recipe_lines_waste_quantity_check CHECK (waste_quantity >= 0),
  ADD CONSTRAINT stock_recipe_lines_waste_kind_check CHECK (waste_percent = 0 OR waste_quantity = 0);

ALTER TABLE stock_recipes
  ADD COLUMN transfer_cost integer NOT NULL DEFAULT 0 CONSTRAINT stock_recipes_transfer_cost_check CHECK (transfer_cost >= 0);
