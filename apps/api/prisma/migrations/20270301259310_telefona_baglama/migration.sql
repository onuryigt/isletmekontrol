-- Çalışanın telefonunu bağlaması için süreli, tek kullanımlık bağlantı. Bağlantının kendisi saklanmaz, yalnız özeti.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, memberships IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Kişi tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE member_phone_links (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  -- LOGIN: kişi kendi parolasıyla girer. SETUP: kasa personeli e-postasını ve parolasını kendisi belirler.
  mode varchar(10) NOT NULL CHECK (mode IN ('LOGIN', 'SETUP')),
  secret_hash text NOT NULL,
  created_by_id uuid NOT NULL,
  created_by_name text,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at timestamp(3) NOT NULL,
  failed_attempts integer NOT NULL DEFAULT 0,
  used_at timestamp(3),
  revoked_at timestamp(3),
  CONSTRAINT member_phone_links_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT member_phone_links_membership_fkey FOREIGN KEY (account_id, membership_id) REFERENCES memberships(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT member_phone_links_end_check CHECK (used_at IS NULL OR revoked_at IS NULL)
);
-- Kişinin aynı anda tek geçerli bağlantısı olur.
CREATE UNIQUE INDEX member_phone_links_waiting_key ON member_phone_links(membership_id) WHERE used_at IS NULL AND revoked_at IS NULL;
CREATE INDEX member_phone_links_account_id_membership_id_created_at_idx ON member_phone_links(account_id, membership_id, created_at);

ALTER TABLE member_phone_links ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_phone_links FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON member_phone_links
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
