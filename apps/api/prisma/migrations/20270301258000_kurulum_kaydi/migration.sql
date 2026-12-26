-- Kurulum sihirbazı: şubenin tek kurulum kaydı ve geri alınabilen toplu eklemeler (menü, masa).
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, businesses, branches IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Şube tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE pos_setups (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  branch_id uuid NOT NULL,
  -- { "MENU": { "status": "DONE", "answer": {…}, "at": "…", "by": "…" } }
  steps jsonb NOT NULL DEFAULT '{}'::jsonb,
  current_step varchar(20) NOT NULL DEFAULT 'BUSINESS',
  version integer NOT NULL DEFAULT 1,
  finished_at timestamp(3),
  updated_by_name text,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pos_setups_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_setups_branch_fkey FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX pos_setups_branch_id_key ON pos_setups(branch_id);
CREATE INDEX pos_setups_account_id_idx ON pos_setups(account_id);

CREATE TABLE pos_setup_batches (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  business_id uuid NOT NULL,
  -- Menü işletmenindir (boş), masalar şubenindir.
  branch_id uuid,
  kind varchar(10) NOT NULL CHECK (kind IN ('MENU', 'TABLES')),
  source varchar(10) NOT NULL CHECK (source IN ('AI', 'SAMPLE', 'EXCEL', 'TABLES')),
  item_ids uuid[] NOT NULL DEFAULT '{}',
  group_ids uuid[] NOT NULL DEFAULT '{}',
  created_by_name text,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  undone_at timestamp(3),
  undone_by_name text,
  CONSTRAINT pos_setup_batches_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_setup_batches_business_fkey FOREIGN KEY (account_id, business_id) REFERENCES businesses(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_setup_batches_branch_fkey FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_setup_batches_branch_check CHECK ((kind = 'TABLES') = (branch_id IS NOT NULL))
);
CREATE INDEX pos_setup_batches_account_id_business_id_created_at_idx ON pos_setup_batches(account_id, business_id, created_at);

ALTER TABLE pos_setups ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_setups FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_setups
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
ALTER TABLE pos_setup_batches ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_setup_batches FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_setup_batches
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
