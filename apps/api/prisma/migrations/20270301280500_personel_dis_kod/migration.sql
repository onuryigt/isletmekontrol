-- simpra-rapor-personel-70: dış programın kasa personelini kendi koduyla yazması (docs/sozlesme/dis-personel.md).
-- Var olan anahtarların grubu değişmez; uçlar yalnız grubu açıkça taşıyan anahtara açılır. Yabancı anahtar için kilitler kısa beklenir, alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, memberships IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE api_keys IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Kişiler ve API anahtarları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

-- Yalnız genişler: var olan satırlar kuralı zaten sağlar, tablo taranmaz.
ALTER TABLE api_keys
  DROP CONSTRAINT api_keys_data_groups_check,
  ADD CONSTRAINT api_keys_data_groups_check CHECK (data_groups <@ ARRAY['SALES','STAFF','STOCK','CATALOG','CATALOG_WRITE','CUSTOMERS_WRITE','ORDERS_WRITE','TICKETS_WRITE','TICKETS_PAY','TICKETS_CANCEL','PURCHASES','STAFF_WRITE','POS_ACTIVITY']) NOT VALID;

CREATE TABLE member_external_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  membership_id uuid NOT NULL,
  code text NOT NULL CHECK (char_length(code) BETWEEN 1 AND 100),
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT member_external_codes_membership_fkey FOREIGN KEY (account_id, membership_id) REFERENCES memberships(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX member_external_codes_account_id_code_key ON member_external_codes(account_id, code);
CREATE UNIQUE INDEX member_external_codes_account_id_membership_id_key ON member_external_codes(account_id, membership_id);
ALTER TABLE member_external_codes ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_external_codes FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON member_external_codes
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
