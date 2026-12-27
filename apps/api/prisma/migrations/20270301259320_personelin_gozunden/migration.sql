-- Yöneticinin seçtiği kişinin yetkisiyle açtığı salt okunur görüntüleme.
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

CREATE TABLE member_view_sessions (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  viewer_membership_id uuid NOT NULL,
  -- Görüntülemeyi başlatan panel oturumu; o kapanınca görüntüleme de biter.
  viewer_session_id uuid NOT NULL,
  viewed_membership_id uuid NOT NULL,
  started_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  expires_at timestamp(3) NOT NULL,
  ended_at timestamp(3),
  CONSTRAINT member_view_sessions_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT member_view_sessions_viewer_fkey FOREIGN KEY (account_id, viewer_membership_id) REFERENCES memberships(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT member_view_sessions_viewed_fkey FOREIGN KEY (account_id, viewed_membership_id) REFERENCES memberships(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX member_view_sessions_account_id_started_at_idx ON member_view_sessions(account_id, started_at);
CREATE INDEX member_view_sessions_viewer_membership_id_idx ON member_view_sessions(viewer_membership_id);

ALTER TABLE member_view_sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE member_view_sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON member_view_sessions
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
