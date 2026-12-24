-- Şubenin ürün talebinde sipariş kuralı: tedarik deposunun teslim günleri, son sipariş saati ve en düşük tutarı. Yalnız ekler.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, branches, stock_warehouses IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Ürün talebi kuralı için gereken tablolar kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE stock_product_request_rules (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  supply_warehouse_id uuid NOT NULL,
  -- Boş: bütün şubeler. Dolu: yalnız bu şube, genel kuralın yerine.
  branch_id uuid,
  mode text NOT NULL,
  weekdays integer[] NOT NULL DEFAULT '{}',
  lead_days integer NOT NULL DEFAULT 0,
  cutoff_minute integer,
  min_amount integer,
  note text,
  updated_by_name text NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL,
  CONSTRAINT stock_product_request_rules_values_check CHECK (
    mode IN ('WARN', 'BLOCK') AND weekdays <@ ARRAY[1,2,3,4,5,6,7] AND lead_days BETWEEN 0 AND 30
    AND (cutoff_minute IS NULL OR cutoff_minute BETWEEN 0 AND 1439) AND (min_amount IS NULL OR min_amount > 0)),
  CONSTRAINT stock_product_request_rules_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT stock_product_request_rules_warehouse_fkey FOREIGN KEY (account_id, supply_warehouse_id) REFERENCES stock_warehouses(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT stock_product_request_rules_branch_fkey FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX stock_product_request_rules_account_id_id_key ON stock_product_request_rules(account_id, id);
CREATE INDEX stock_product_request_rules_account_id_idx ON stock_product_request_rules(account_id);
CREATE UNIQUE INDEX stock_product_request_rules_general_key ON stock_product_request_rules(supply_warehouse_id) WHERE branch_id IS NULL;
CREATE UNIQUE INDEX stock_product_request_rules_branch_key ON stock_product_request_rules(supply_warehouse_id, branch_id) WHERE branch_id IS NOT NULL;
ALTER TABLE stock_product_request_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE stock_product_request_rules FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON stock_product_request_rules
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
