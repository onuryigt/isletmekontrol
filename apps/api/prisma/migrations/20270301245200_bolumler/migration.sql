-- Bölümler: mutfak, servis gibi. Çalışan girişte bölümünü seçer, çalışma saati bölüme göre ayrılır (docs/sozlesme/vardiya-kurallari-ve-bolum.md).
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, businesses IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Hesap ve işletme tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE departments (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  business_id uuid NOT NULL,
  name varchar(60) NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  archived_at timestamp(3),
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL,
  CONSTRAINT departments_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT departments_account_id_business_id_fkey FOREIGN KEY (account_id, business_id) REFERENCES businesses(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX departments_account_id_idx ON departments(account_id);
CREATE INDEX departments_business_id_idx ON departments(business_id);
-- Aynı anda eklenen iki aynı adın ikincisi kabul edilmez.
CREATE UNIQUE INDEX departments_active_name_key ON departments(business_id, lower(name)) WHERE archived_at IS NULL;
ALTER TABLE departments ENABLE ROW LEVEL SECURITY;
ALTER TABLE departments FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON departments
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
