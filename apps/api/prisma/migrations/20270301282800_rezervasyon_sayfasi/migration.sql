-- Misafirin internetten rezervasyon istemesi: şubenin sayfa ayarı ve isteğin nereden geldiği.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir, açık satış uzun süre beklemez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, branches IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE pos_reservations IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Rezervasyon tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_reservations ADD COLUMN online boolean NOT NULL DEFAULT false;

CREATE TABLE pos_reservation_pages (
  branch_id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  enabled boolean NOT NULL DEFAULT false,
  step_minutes integer NOT NULL,
  notice_minutes integer NOT NULL,
  days_ahead integer NOT NULL,
  max_party integer NOT NULL,
  duration_minutes integer NOT NULL,
  last_minutes integer NOT NULL,
  phone text,
  note text,
  version integer NOT NULL DEFAULT 1,
  updated_by_name text,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL,
  CONSTRAINT pos_reservation_pages_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_reservation_pages_branch_fkey FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_reservation_pages_rules_check CHECK (step_minutes IN (15, 30, 60) AND notice_minutes >= 0 AND days_ahead > 0 AND max_party > 0 AND duration_minutes > 0 AND last_minutes >= 0)
);
CREATE UNIQUE INDEX pos_reservation_pages_account_id_branch_id_key ON pos_reservation_pages(account_id, branch_id);
ALTER TABLE pos_reservation_pages ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_reservation_pages FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_reservation_pages
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
