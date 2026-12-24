-- Hazır ürün listesi: sayım, sipariş ve transferi sırasıyla dolduran adlı liste. Yalnız ekler.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, businesses, stock_units, stock_products IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Hazır ürün listesi için gereken tablolar kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE stock_product_lists (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  business_id uuid NOT NULL,
  name text NOT NULL,
  note text,
  updated_by_name text NOT NULL,
  archived_at timestamp(3),
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL,
  CONSTRAINT stock_product_lists_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT stock_product_lists_account_id_business_id_fkey FOREIGN KEY (account_id, business_id) REFERENCES businesses(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX stock_product_lists_account_id_id_key ON stock_product_lists(account_id, id);
CREATE INDEX stock_product_lists_account_id_business_id_idx ON stock_product_lists(account_id, business_id);
ALTER TABLE stock_product_lists ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_product_lists FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_product_lists
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

CREATE TABLE stock_product_list_lines (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  list_id uuid NOT NULL,
  product_id uuid NOT NULL,
  -- Sipariş ve transferde önerilen miktar. Boş: kişi yazar.
  quantity numeric(18, 4),
  unit_id uuid,
  sort_order integer NOT NULL,
  -- Birimsiz miktar olmaz: kartın birimi değişince anlamı kayardı.
  CONSTRAINT stock_product_list_lines_quantity_check CHECK (quantity IS NULL OR (quantity > 0 AND unit_id IS NOT NULL)),
  CONSTRAINT stock_product_list_lines_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT stock_product_list_lines_account_id_list_id_fkey FOREIGN KEY (account_id, list_id) REFERENCES stock_product_lists(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT stock_product_list_lines_account_id_product_id_fkey FOREIGN KEY (account_id, product_id) REFERENCES stock_products(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT stock_product_list_lines_account_id_unit_id_fkey FOREIGN KEY (account_id, unit_id) REFERENCES stock_units(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX stock_product_list_lines_list_id_product_id_key ON stock_product_list_lines(list_id, product_id);
CREATE INDEX stock_product_list_lines_account_id_product_id_idx ON stock_product_list_lines(account_id, product_id);
ALTER TABLE stock_product_list_lines ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_product_list_lines FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_product_list_lines
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
