-- Kişinin bu hesapta kullandığı panel/telefon oturumları, kişi başına güvenlik ayarı ve bildirim adresinin oturumu.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, memberships IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE push_devices IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Kişi tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

-- Oturumun kendisi kişiye aittir (user_sessions). Burada yalnız bu hesapta kullanılan oturumlar durur.
CREATE TABLE member_sessions (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  membership_id uuid NOT NULL,
  session_id uuid NOT NULL,
  user_agent varchar(300),
  app_version varchar(40),
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  last_seen_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- Dolu: bu oturum bu hesapta artık kullanılamaz.
  revoked_at timestamp(3),
  revoked_by_name text,
  CONSTRAINT member_sessions_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT member_sessions_membership_fkey FOREIGN KEY (account_id, membership_id) REFERENCES memberships(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX member_sessions_membership_id_session_id_key ON member_sessions(membership_id, session_id);
CREATE INDEX member_sessions_account_id_last_seen_at_idx ON member_sessions(account_id, last_seen_at);

CREATE TABLE member_security (
  membership_id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  -- Bu andan önce açılmış oturumlar bu hesapta geçersizdir.
  sessions_valid_after timestamp(3),
  -- Kişi satış ekranına yalnız telefonundaki QR onayıyla girer; PIN'i hiçbir yerde geçmez.
  till_qr_only boolean NOT NULL DEFAULT false,
  till_qr_only_at timestamp(3),
  till_qr_only_by_name text,
  updated_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT member_security_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT member_security_membership_fkey FOREIGN KEY (account_id, membership_id) REFERENCES memberships(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX member_security_account_id_idx ON member_security(account_id);

-- Telefon hangi oturumla kaydoldu; oturum kapanınca bildirim adresi de silinir. Eski kayıtlarda boş.
ALTER TABLE push_devices ADD COLUMN session_id uuid;

ALTER TABLE member_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON member_sessions
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE member_security ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_security FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON member_security
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
