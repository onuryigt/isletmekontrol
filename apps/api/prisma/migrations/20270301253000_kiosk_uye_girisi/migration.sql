-- Kioskta üye girişi: kart kodu ya da SMS koduyla tanınan üye ve hatalı denemeler (docs/sozlesme/kioskta-uye.md).
-- Telefon ve kod açık yazılmaz, yalnız özetleri durur. Kayıtlar iki gün sonra silinir.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE branches, loyalty_members IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Şube ve üye tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE pos_kiosk_members (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  terminal_id uuid NOT NULL,
  session_hash text NOT NULL,
  method varchar(8) NOT NULL,
  member_id uuid,
  phone_hash text,
  code_hash text,
  attempts integer NOT NULL DEFAULT 0,
  expires_at timestamp(3) NOT NULL,
  verified_at timestamp(3),
  used_at timestamp(3),
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pos_kiosk_members_method_check CHECK (method IN ('CARD', 'SMS')),
  CONSTRAINT pos_kiosk_members_verified_check CHECK (verified_at IS NULL OR member_id IS NOT NULL),
  CONSTRAINT pos_kiosk_members_account_id_branch_id_fkey FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_kiosk_members_account_id_member_id_fkey FOREIGN KEY (account_id, member_id) REFERENCES loyalty_members(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX pos_kiosk_members_account_id_branch_id_session_hash_idx ON pos_kiosk_members(account_id, branch_id, session_hash);
CREATE INDEX pos_kiosk_members_terminal_id_created_at_idx ON pos_kiosk_members(terminal_id, created_at);
CREATE INDEX pos_kiosk_members_account_id_phone_hash_created_at_idx ON pos_kiosk_members(account_id, phone_hash, created_at);
CREATE INDEX pos_kiosk_members_account_id_member_id_idx ON pos_kiosk_members(account_id, member_id);
ALTER TABLE pos_kiosk_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_kiosk_members FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_kiosk_members
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
