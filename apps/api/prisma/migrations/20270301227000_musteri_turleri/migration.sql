-- İşletmenin tanımlı müşteri türleri (docs/sozlesme/musteri-karti.md). Yeni tablo; var olan veri okunmaz.
-- Müşterideki eski serbest metin (pos_customers.kind) olduğu gibi kalır.
CREATE TABLE pos_customer_types (
  id uuid PRIMARY KEY, account_id uuid NOT NULL, business_id uuid NOT NULL,
  name text NOT NULL CONSTRAINT pos_customer_types_name_check CHECK (length(name) BETWEEN 1 AND 35),
  -- Büyük küçük harf ve Türkçe harf ayrımı olmadan karşılaştırılan ad.
  name_key text NOT NULL, sort_order integer NOT NULL DEFAULT 0, archived_at timestamp(3),
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at timestamp(3) NOT NULL,
  CONSTRAINT pos_customer_types_account_id_business_id_fkey FOREIGN KEY (account_id, business_id) REFERENCES businesses(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX pos_customer_types_account_id_id_key ON pos_customer_types(account_id, id);
CREATE UNIQUE INDEX pos_customer_types_business_id_name_key_key ON pos_customer_types(business_id, name_key) WHERE archived_at IS NULL;
ALTER TABLE pos_customer_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_customer_types FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_customer_types USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Uygulama rolünün yetkileri geçişten sonra ayrı bir adımda verilir; müşteri tablosunu kullanan roller burada da aynı yetkiyi alır.
DO $$
DECLARE g record;
BEGIN
  FOR g IN SELECT a.grantee::regrole::text AS role, string_agg(DISTINCT a.privilege_type, ',') AS privileges
    FROM pg_class c, aclexplode(c.relacl) a
    WHERE c.oid = 'pos_customers'::regclass AND a.grantee <> 0 AND a.grantee <> c.relowner
      AND a.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE')
    GROUP BY a.grantee
  LOOP
    EXECUTE format('GRANT %s ON pos_customer_types TO %s', g.privileges, g.role);
  END LOOP;
END $$;
