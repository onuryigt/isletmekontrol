-- Yanlış kupon kodu sayacı: bütün sunucular aynı sayacı görür, yeniden başlatma sıfırlamaz (docs/pos-4b.md).
-- Kasa (panelde kişi) başına tek satır; hesap silinince satırı da gider. Var olan tabloda veri okunmaz, sütun değişmez.
CREATE TABLE pos_coupon_misses (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE, actor_id uuid NOT NULL,
  count integer NOT NULL, window_started_at timestamp(3) NOT NULL,
  PRIMARY KEY (account_id, actor_id)
);
ALTER TABLE pos_coupon_misses ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_coupon_misses FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_coupon_misses USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

-- Uygulama rolünün yetkileri geçişten sonra ayrı bir adımda verilir; kupon tablosunu kullanan roller burada da aynı yetkiyi alır.
DO $$
DECLARE g record;
BEGIN
  FOR g IN SELECT a.grantee::regrole::text AS role, string_agg(DISTINCT a.privilege_type, ',') AS privileges
    FROM pg_class c, aclexplode(c.relacl) a
    WHERE c.oid = 'pos_coupon_codes'::regclass AND a.grantee <> 0 AND a.grantee <> c.relowner
      AND a.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE')
    GROUP BY a.grantee
  LOOP
    EXECUTE format('GRANT %s ON pos_coupon_misses TO %s', g.privileges, g.role);
  END LOOP;
END $$;
