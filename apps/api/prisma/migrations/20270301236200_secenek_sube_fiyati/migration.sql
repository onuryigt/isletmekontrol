-- Seçeneğin şubeye özgü ek fiyatı (docs/sozlesme/secenek-sinir-fiyat-boy.md). Satırı olmayan şube seçeneğin merkez fiyatını kullanır. Yalnız ekler.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, branches, pos_options IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Şube seçenek fiyatları için gereken tablolar kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE pos_option_prices (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  option_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  -- Kuruş, KDV dahil. Porsiyonda (küçük boy) eksi olabilir.
  price_delta integer NOT NULL,
  updated_by_name text,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL,
  CONSTRAINT pos_option_prices_price_delta_check CHECK (price_delta BETWEEN -100000000 AND 100000000),
  CONSTRAINT pos_option_prices_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_option_prices_account_id_option_id_fkey FOREIGN KEY (account_id, option_id) REFERENCES pos_options(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_option_prices_account_id_branch_id_fkey FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX pos_option_prices_option_id_branch_id_key ON pos_option_prices(option_id, branch_id);
CREATE INDEX pos_option_prices_account_id_idx ON pos_option_prices(account_id);
CREATE INDEX pos_option_prices_branch_id_idx ON pos_option_prices(branch_id);
ALTER TABLE pos_option_prices ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_option_prices FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_option_prices
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Uygulama rolünün yetkileri geçişten sonra ayrı bir adımda verilir; seçenek tablosunu kullanan roller burada da aynı yetkiyi alır.
DO $$
DECLARE g record;
BEGIN
  FOR g IN SELECT a.grantee::regrole::text AS role, string_agg(DISTINCT a.privilege_type, ',') AS privileges
    FROM pg_class c, aclexplode(c.relacl) a
    WHERE c.oid = 'pos_options'::regclass AND a.grantee <> 0 AND a.grantee <> c.relowner
      AND a.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE')
    GROUP BY a.grantee
  LOOP
    EXECUTE format('GRANT %s ON pos_option_prices TO %s', g.privileges, g.role);
  END LOOP;
END $$;
