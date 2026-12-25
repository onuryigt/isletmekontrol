-- QR menü taslağı ve yayın geçmişi: içerik yayımlanana kadar misafire görünmez, son yayın geri alınır.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, branches IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Şube tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE pos_qr_menu_versions (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  status varchar(10) NOT NULL DEFAULT 'DRAFT' CHECK (status IN ('DRAFT', 'PUBLISHED', 'UNDONE')),
  revision integer NOT NULL DEFAULT 1,
  content jsonb NOT NULL,
  -- Taslakta: açıldığı andaki menü. Yayında: yayının yerine geçtiği menü (geri alınca döner).
  base jsonb NOT NULL,
  updated_by_name text,
  published_at timestamp(3),
  published_by_name text,
  undone_at timestamp(3),
  undone_by_name text,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pos_qr_menu_versions_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_qr_menu_versions_branch_fkey FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_qr_menu_versions_published_check CHECK (status = 'DRAFT' OR published_at IS NOT NULL)
);
CREATE UNIQUE INDEX pos_qr_menu_versions_branch_draft ON pos_qr_menu_versions(branch_id) WHERE status = 'DRAFT';
CREATE INDEX pos_qr_menu_versions_account_id_branch_id_published_at_idx ON pos_qr_menu_versions(account_id, branch_id, published_at);
ALTER TABLE pos_qr_menu_versions ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_qr_menu_versions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_qr_menu_versions
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
