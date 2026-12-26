-- Tedarikçinin geçerli fiyatı (anlaşma ya da süreli teklif): tedarikçi, ürün, birim fiyat ve geçerlilik. Yalnız ekler.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, businesses, ledger_parties, stock_products, stock_units IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Tedarikçi fiyatı için gereken tablolar kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE supplier_prices (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  business_id uuid NOT NULL,
  supplier_id uuid NOT NULL,
  product_id uuid NOT NULL,
  unit_id uuid NOT NULL,
  unit_price numeric(18,6) NOT NULL,
  valid_from date NOT NULL,
  valid_to date,
  note text,
  created_by_name text NOT NULL,
  updated_by_name text NOT NULL,
  archived_at timestamp(3),
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL,
  CONSTRAINT supplier_prices_values_check CHECK (unit_price > 0 AND (valid_to IS NULL OR valid_to >= valid_from)),
  CONSTRAINT supplier_prices_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT supplier_prices_account_id_business_id_fkey FOREIGN KEY (account_id, business_id) REFERENCES businesses(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT supplier_prices_account_id_supplier_id_fkey FOREIGN KEY (account_id, supplier_id) REFERENCES ledger_parties(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT supplier_prices_account_id_product_id_fkey FOREIGN KEY (account_id, product_id) REFERENCES stock_products(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT supplier_prices_account_id_unit_id_fkey FOREIGN KEY (account_id, unit_id) REFERENCES stock_units(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX supplier_prices_account_id_id_key ON supplier_prices(account_id, id);
CREATE INDEX supplier_prices_account_id_idx ON supplier_prices(account_id);
CREATE INDEX supplier_prices_business_id_product_id_idx ON supplier_prices(business_id, product_id);
-- Aynı tedarikçinin aynı ürününe aynı günden başlayan tek geçerli fiyat.
CREATE UNIQUE INDEX supplier_prices_start_key ON supplier_prices(supplier_id, product_id, valid_from) WHERE archived_at IS NULL;
ALTER TABLE supplier_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE supplier_prices FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON supplier_prices
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
