-- Önceden ödenen ürün paketi (ör. 10 kahve): tanım, satılan paketin hakkı ve hakkın düştüğü kalem.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir, açık satış uzun süre beklemez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, businesses, pos_menu_items IN SHARE ROW EXCLUSIVE MODE;
      LOCK TABLE pos_ticket_lines IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Satış tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_ticket_lines
  ADD COLUMN package_grant_id uuid,
  ADD COLUMN package_used_at timestamp(3);
CREATE INDEX pos_ticket_lines_package_grant_id_idx ON pos_ticket_lines(package_grant_id);

CREATE TABLE pos_item_packages (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  business_id uuid NOT NULL,
  menu_item_id uuid NOT NULL,
  item_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  category_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  quantity integer NOT NULL,
  daily_limit integer,
  valid_days integer,
  archived_at timestamp(3),
  updated_by_name text NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL,
  CONSTRAINT pos_item_packages_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_item_packages_account_id_business_id_fkey FOREIGN KEY (account_id, business_id) REFERENCES businesses(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_item_packages_rules_check CHECK (quantity > 0 AND (daily_limit IS NULL OR daily_limit > 0) AND (valid_days IS NULL OR valid_days > 0))
);
CREATE UNIQUE INDEX pos_item_packages_account_id_id_key ON pos_item_packages(account_id, id);
CREATE UNIQUE INDEX pos_item_packages_business_id_menu_item_id_key ON pos_item_packages(business_id, menu_item_id);
ALTER TABLE pos_item_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_item_packages FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_item_packages
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

CREATE TABLE pos_package_grants (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  business_id uuid NOT NULL,
  package_id uuid NOT NULL,
  line_id uuid NOT NULL,
  member_id uuid,
  name text NOT NULL,
  item_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  category_ids uuid[] NOT NULL DEFAULT ARRAY[]::uuid[],
  quantity integer NOT NULL,
  daily_limit integer,
  expires_on date,
  note text,
  updated_by_name text,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL,
  CONSTRAINT pos_package_grants_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_package_grants_account_id_package_id_fkey FOREIGN KEY (account_id, package_id) REFERENCES pos_item_packages(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_package_grants_quantity_check CHECK (quantity > 0)
);
CREATE UNIQUE INDEX pos_package_grants_line_id_key ON pos_package_grants(line_id);
CREATE INDEX pos_package_grants_business_id_member_id_idx ON pos_package_grants(business_id, member_id);
CREATE INDEX pos_package_grants_account_id_package_id_idx ON pos_package_grants(account_id, package_id);
ALTER TABLE pos_package_grants ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_package_grants FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_package_grants
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
