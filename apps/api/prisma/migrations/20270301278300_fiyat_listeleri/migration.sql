-- Adlı fiyat listeleri (docs/sozlesme/fiyat-listeleri.md). Listesi olmayan işletmede bugünkü fiyat sürer.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir. Satış bu sırada durmaz.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE businesses, branches, pos_areas IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Gereken tablolar kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE pos_price_lists (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  business_id uuid NOT NULL,
  name text NOT NULL,
  updated_by_name text NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT now(),
  updated_at timestamp(3) NOT NULL DEFAULT now(),
  UNIQUE (account_id, id),
  FOREIGN KEY (account_id, business_id) REFERENCES businesses(account_id, id) ON DELETE CASCADE
);
CREATE INDEX pos_price_lists_business_id_idx ON pos_price_lists(business_id);

CREATE TABLE pos_price_list_prices (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  list_id uuid NOT NULL,
  -- `item:<ürün>` ya da `option:<seçenek>`; kanal fiyatlarıyla aynı adres.
  target text NOT NULL,
  price integer NOT NULL,
  FOREIGN KEY (account_id, list_id) REFERENCES pos_price_lists(account_id, id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX pos_price_list_prices_list_id_target_key ON pos_price_list_prices(list_id, target);

-- Listenin geçtiği yer: `area_id` boşsa şubenin tamamı, doluysa yalnız o bölüm.
CREATE TABLE pos_price_list_links (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  list_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  area_id uuid,
  FOREIGN KEY (account_id, list_id) REFERENCES pos_price_lists(account_id, id) ON DELETE CASCADE,
  FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE,
  FOREIGN KEY (account_id, area_id) REFERENCES pos_areas(account_id, id) ON DELETE CASCADE
);
CREATE INDEX pos_price_list_links_list_id_idx ON pos_price_list_links(list_id);
CREATE INDEX pos_price_list_links_branch_id_idx ON pos_price_list_links(branch_id);
CREATE UNIQUE INDEX pos_price_list_links_area_id_key ON pos_price_list_links(area_id);
CREATE UNIQUE INDEX pos_price_list_links_branch_key ON pos_price_list_links(branch_id) WHERE area_id IS NULL;

DO $$
DECLARE
  g record;
  t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['pos_price_lists', 'pos_price_list_prices', 'pos_price_list_links'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id())', t);
    -- Uygulama rolünün yetkileri ayrı adımda verilir; satış paketi listeleri hemen okur.
    FOR g IN SELECT a.grantee::regrole::text AS role, string_agg(DISTINCT a.privilege_type, ',') AS privileges
      FROM pg_class c, aclexplode(c.relacl) a
      WHERE c.oid = 'pos_drawer_sessions'::regclass AND a.grantee <> 0 AND a.grantee <> c.relowner
        AND a.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE')
      GROUP BY a.grantee
    LOOP
      EXECUTE format('GRANT %s ON %I TO %s', g.privileges, t, g.role);
    END LOOP;
  END LOOP;
END $$;
