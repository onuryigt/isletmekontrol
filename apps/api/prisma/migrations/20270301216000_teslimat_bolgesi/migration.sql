-- Teslimat bölgesi: haritasız mahalle listesi, bölgenin en az tutarı ve ücreti (docs/sozlesme/teslimat-bolgesi.md).
-- Yeni tablo; var olan veri okunmaz. Bölgesi olmayan şubede hiçbir davranış değişmez.
CREATE TABLE pos_delivery_zones (
  id uuid PRIMARY KEY, account_id uuid NOT NULL, branch_id uuid NOT NULL,
  name text NOT NULL CONSTRAINT pos_delivery_zones_name_check CHECK (length(name) BETWEEN 1 AND 60),
  neighborhoods text[] NOT NULL CONSTRAINT pos_delivery_zones_neighborhoods_check CHECK (cardinality(neighborhoods) BETWEEN 1 AND 200),
  -- Boş: şubenin genel alt sınırı geçerlidir. Tutarlar kuruş, ücret KDV dahildir.
  minimum integer CONSTRAINT pos_delivery_zones_minimum_check CHECK (minimum >= 0),
  fee integer NOT NULL DEFAULT 0 CONSTRAINT pos_delivery_zones_fee_check CHECK (fee >= 0),
  tax_rate_bp integer NOT NULL DEFAULT 0 CONSTRAINT pos_delivery_zones_tax_rate_bp_check CHECK (tax_rate_bp BETWEEN 0 AND 10000),
  active boolean NOT NULL DEFAULT true, sort_order integer NOT NULL DEFAULT 0,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at timestamp(3) NOT NULL,
  CONSTRAINT pos_delivery_zones_account_id_branch_id_fkey FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX pos_delivery_zones_branch_id_name_key ON pos_delivery_zones(branch_id, name);
CREATE INDEX pos_delivery_zones_account_id_branch_id_idx ON pos_delivery_zones(account_id, branch_id);
ALTER TABLE pos_delivery_zones ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_delivery_zones FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_delivery_zones USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Uygulama rolünün yetkileri geçişten sonra ayrı bir adımda verilir; adres tablosunu kullanan roller burada da aynı yetkiyi alır.
DO $$
DECLARE g record;
BEGIN
  FOR g IN SELECT a.grantee::regrole::text AS role, string_agg(DISTINCT a.privilege_type, ',') AS privileges
    FROM pg_class c, aclexplode(c.relacl) a
    WHERE c.oid = 'pos_addresses'::regclass AND a.grantee <> 0 AND a.grantee <> c.relowner
      AND a.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE')
    GROUP BY a.grantee
  LOOP
    EXECUTE format('GRANT %s ON pos_delivery_zones TO %s', g.privileges, g.role);
  END LOOP;
END $$;
