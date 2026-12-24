-- Tek kullanımlık kupon (docs/pos-4b.md "Tek kullanımlık kupon").
-- Kampanyanın kupon türü: SHARED tek ortak kod (bugünkü davranış), SINGLE toplu üretilen tek kullanımlık kodlar.
-- Kasa kampanya tablosunu her satışta okur: kilit kısa beklenir, alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_promotions IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Kampanya tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_promotions
  ADD COLUMN coupon_kind text NOT NULL DEFAULT 'SHARED' CONSTRAINT pos_promotions_coupon_kind_check CHECK (coupon_kind IN ('SHARED','SINGLE')),
  ADD CONSTRAINT pos_promotions_account_id_id_key UNIQUE (account_id, id);

-- request_id: tekrar gönderilen üretim isteği aynı partiyi bulur.
CREATE TABLE pos_coupon_batches (
  id uuid PRIMARY KEY, account_id uuid NOT NULL, business_id uuid NOT NULL, promotion_id uuid NOT NULL,
  request_id uuid NOT NULL, count integer NOT NULL CHECK (count BETWEEN 1 AND 10000),
  created_by_name text, created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  UNIQUE(account_id,id), UNIQUE(account_id,request_id),
  FOREIGN KEY(account_id,promotion_id) REFERENCES pos_promotions(account_id,id) ON DELETE CASCADE
);
CREATE INDEX pos_coupon_batches_promotion_id_idx ON pos_coupon_batches(promotion_id);

-- Kodun durumu saklanmaz: ayrıldığı adisyonun durumundan ve sürenin dolmasından bulunur.
CREATE TABLE pos_coupon_codes (
  id uuid PRIMARY KEY, account_id uuid NOT NULL, business_id uuid NOT NULL, promotion_id uuid NOT NULL, batch_id uuid NOT NULL,
  code text NOT NULL,
  ticket_id uuid, reserved_at timestamp(3), reserved_until timestamp(3), reserved_by_name text,
  cancelled_at timestamp(3), cancelled_by_name text,
  UNIQUE(account_id,id), UNIQUE(business_id,code),
  FOREIGN KEY(account_id,promotion_id) REFERENCES pos_promotions(account_id,id) ON DELETE CASCADE,
  FOREIGN KEY(account_id,batch_id) REFERENCES pos_coupon_batches(account_id,id) ON DELETE CASCADE
);
CREATE INDEX pos_coupon_codes_promotion_id_idx ON pos_coupon_codes(promotion_id);
CREATE INDEX pos_coupon_codes_batch_id_idx ON pos_coupon_codes(batch_id);
CREATE INDEX pos_coupon_codes_ticket_id_idx ON pos_coupon_codes(ticket_id) WHERE ticket_id IS NOT NULL;

DO $$
DECLARE t text; g record;
BEGIN
  FOREACH t IN ARRAY ARRAY['pos_coupon_batches','pos_coupon_codes'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format('CREATE POLICY tenant_isolation ON %I USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id())', t);
    -- Uygulama rolünün yetkileri geçişten sonra ayrı bir adımda verilir; kampanya tablosunu kullanan roller burada da aynı yetkiyi alır.
    FOR g IN SELECT a.grantee::regrole::text AS role, string_agg(DISTINCT a.privilege_type, ',') AS privileges
      FROM pg_class c, aclexplode(c.relacl) a
      WHERE c.oid = 'pos_promotions'::regclass AND a.grantee <> 0 AND a.grantee <> c.relowner
        AND a.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE')
      GROUP BY a.grantee
    LOOP
      EXECUTE format('GRANT %s ON %I TO %s', g.privileges, t, g.role);
    END LOOP;
  END LOOP;
END $$;
