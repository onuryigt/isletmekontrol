-- Dövizle ödeme (docs/sozlesme/dovizle-odeme.md). Kuru olmayan işletmede bugünkü davranış sürer.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir. Satış bu sırada durmaz.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE businesses IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE pos_ticket_payments IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Gereken tablolar kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE pos_currency_rates (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  business_id uuid NOT NULL,
  code text NOT NULL CONSTRAINT pos_currency_rates_code_check CHECK (code ~ '^[A-Z]{3}$'),
  -- 1 birim dövizin işletme para birimindeki karşılığı.
  rate numeric(14,6) NOT NULL CONSTRAINT pos_currency_rates_rate_check CHECK (rate > 0),
  active boolean NOT NULL DEFAULT true,
  updated_by_name text NOT NULL,
  updated_at timestamp(3) NOT NULL DEFAULT now(),
  FOREIGN KEY (account_id, business_id) REFERENCES businesses(account_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX pos_currency_rates_business_id_code_key ON pos_currency_rates(business_id, code);

-- Alınan döviz ve o andaki kur; işletme birimindeki karşılığı `tendered` sütunundadır.
ALTER TABLE pos_ticket_payments ADD COLUMN foreign_code text, ADD COLUMN foreign_amount integer, ADD COLUMN foreign_rate numeric(14,6);

DO $$
DECLARE
  g record;
BEGIN
  ALTER TABLE pos_currency_rates ENABLE ROW LEVEL SECURITY;
  ALTER TABLE pos_currency_rates FORCE ROW LEVEL SECURITY;
  CREATE POLICY tenant_isolation ON pos_currency_rates USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
  -- Uygulama rolünün yetkileri ayrı adımda verilir; satış ekranı kurları hemen okur.
  FOR g IN SELECT a.grantee::regrole::text AS role, string_agg(DISTINCT a.privilege_type, ',') AS privileges
    FROM pg_class c, aclexplode(c.relacl) a
    WHERE c.oid = 'pos_drawer_sessions'::regclass AND a.grantee <> 0 AND a.grantee <> c.relowner
      AND a.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE')
    GROUP BY a.grantee
  LOOP
    EXECUTE format('GRANT %s ON pos_currency_rates TO %s', g.privileges, g.role);
  END LOOP;
END $$;
