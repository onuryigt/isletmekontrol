-- Transferde satış fiyatı kuralı: depo çiftine göre maliyete eklenen yüzde. Yalnız ekler.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, stock_warehouses IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Transfer fiyat kuralı için gereken tablolar kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE stock_transfer_price_rules (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  source_warehouse_id uuid NOT NULL,
  target_warehouse_id uuid NOT NULL,
  -- Maliyete eklenen oran, on binde (1500 = %15). 0: maliyetine.
  markup_bp integer NOT NULL,
  note text,
  updated_by_name text NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL,
  CONSTRAINT stock_transfer_price_rules_values_check CHECK (markup_bp BETWEEN 0 AND 100000 AND source_warehouse_id <> target_warehouse_id),
  CONSTRAINT stock_transfer_price_rules_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT stock_transfer_price_rules_source_fkey FOREIGN KEY (account_id, source_warehouse_id) REFERENCES stock_warehouses(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT stock_transfer_price_rules_target_fkey FOREIGN KEY (account_id, target_warehouse_id) REFERENCES stock_warehouses(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX stock_transfer_price_rules_account_id_id_key ON stock_transfer_price_rules(account_id, id);
CREATE INDEX stock_transfer_price_rules_account_id_idx ON stock_transfer_price_rules(account_id);
CREATE UNIQUE INDEX stock_transfer_price_rules_pair_key ON stock_transfer_price_rules(source_warehouse_id, target_warehouse_id);
CREATE INDEX stock_transfer_price_rules_target_idx ON stock_transfer_price_rules(account_id, target_warehouse_id);
ALTER TABLE stock_transfer_price_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_transfer_price_rules FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_transfer_price_rules
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
