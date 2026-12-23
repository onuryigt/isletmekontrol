-- Reçete satırında fire yüzdesi ve reçetede ek maliyet kalemleri (işçilik, paketleme, diğer).
-- Yalnız ekler. `base_quantity` brüt miktardır; önceki sürüm onu okuduğu için stok ve maliyeti doğru hesaplar.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE stock_recipes, stock_recipe_lines, stock_recipe_versions IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Reçete tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE stock_recipe_lines
  ADD COLUMN waste_percent numeric(5,2) NOT NULL DEFAULT 0 CONSTRAINT stock_recipe_lines_waste_percent_check CHECK (waste_percent BETWEEN 0 AND 95);

ALTER TABLE stock_recipes
  ADD COLUMN labor_cost integer NOT NULL DEFAULT 0 CONSTRAINT stock_recipes_labor_cost_check CHECK (labor_cost >= 0),
  ADD COLUMN packaging_cost integer NOT NULL DEFAULT 0 CONSTRAINT stock_recipes_packaging_cost_check CHECK (packaging_cost >= 0),
  ADD COLUMN other_cost integer NOT NULL DEFAULT 0 CONSTRAINT stock_recipes_other_cost_check CHECK (other_cost >= 0);

-- Boş: sürüm bu kalemleri değiştirmiyor.
ALTER TABLE stock_recipe_versions ADD COLUMN extra_costs jsonb;
