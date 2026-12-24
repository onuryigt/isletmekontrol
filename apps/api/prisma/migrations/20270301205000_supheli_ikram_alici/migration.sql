-- Şüpheli işlem: ikram ve ödenmez kuralı, bildirim alıcıları ve "bu fiş için haber verildi" kaydı (docs/asama-37.md "İkram, ödenmez ve alıcı").
-- Fiş tablosuna sütun eklenmez; yalnız yabancı anahtar için kısa kilit alınır. Alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE sales IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE sale_alert_settings IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Satış tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

-- Yeni kurallar kapalı başlar: bugünkü ekranın listesi ve bildirimi değişmez.
-- notify_member_ids boşsa şubenin satışlarını gören herkes alır (bugünkü davranış).
ALTER TABLE sale_alert_settings
  ADD COLUMN treat_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN treat_min_total integer NOT NULL DEFAULT 0 CONSTRAINT sale_alert_settings_treat_min_total_check CHECK (treat_min_total >= 0),
  ADD COLUMN unpaid_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN unpaid_min_total integer NOT NULL DEFAULT 0 CONSTRAINT sale_alert_settings_unpaid_min_total_check CHECK (unpaid_min_total >= 0),
  ADD COLUMN notify_member_ids uuid[] NOT NULL DEFAULT '{}';

CREATE TABLE sale_alert_notices (
  account_id uuid NOT NULL,
  sale_id uuid NOT NULL,
  kind text NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT sale_alert_notices_pkey PRIMARY KEY (sale_id, kind),
  CONSTRAINT sale_alert_notices_account_id_sale_id_fkey FOREIGN KEY (account_id, sale_id) REFERENCES sales(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX sale_alert_notices_account_id_sale_id_idx ON sale_alert_notices(account_id, sale_id);

ALTER TABLE sale_alert_notices ENABLE ROW LEVEL SECURITY;
ALTER TABLE sale_alert_notices FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON sale_alert_notices
  USING (account_id = app_current_account_id())
  WITH CHECK (account_id = app_current_account_id());

-- Uygulama rolünün yetkileri geçişten sonra ayrı bir adımda verilir; kural tablosunu kullanan roller burada da aynı yetkiyi alır.
DO $$
DECLARE g record;
BEGIN
  FOR g IN SELECT a.grantee::regrole::text AS role, string_agg(DISTINCT a.privilege_type, ',') AS privileges
    FROM pg_class c, aclexplode(c.relacl) a
    WHERE c.oid = 'sale_alert_settings'::regclass AND a.grantee <> 0 AND a.grantee <> c.relowner
      AND a.privilege_type IN ('SELECT','INSERT','UPDATE','DELETE')
    GROUP BY a.grantee
  LOOP
    EXECUTE format('GRANT %s ON sale_alert_notices TO %s', g.privileges, g.role);
  END LOOP;
END $$;
