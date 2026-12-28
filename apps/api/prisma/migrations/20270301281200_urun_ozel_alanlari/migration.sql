-- Ürünün işletmece tanımlanan ek alanları ve değerleri (docs/sozlesme/urun-ek-alanlari.md).
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, businesses, pos_menu_items IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'İşletme ve katalog tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE pos_item_fields (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  business_id uuid NOT NULL,
  name varchar(40) NOT NULL,
  -- Türkçe küçük harfli ad: aynı alan iki kez açılmaz.
  name_key varchar(60) NOT NULL,
  kind text NOT NULL CONSTRAINT pos_item_fields_kind_check CHECK (kind IN ('TEXT','NUMBER','DATE','CHOICE')),
  -- Yalnız CHOICE: seçilebilecek değerler.
  options text[] NOT NULL DEFAULT '{}',
  sort_order integer NOT NULL DEFAULT 0,
  archived_at timestamp(3),
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL,
  CONSTRAINT pos_item_fields_options_check CHECK ((kind = 'CHOICE') = (cardinality(options) > 0)),
  CONSTRAINT pos_item_fields_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_item_fields_business_fkey FOREIGN KEY (account_id, business_id) REFERENCES businesses(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX pos_item_fields_account_id_id_key ON pos_item_fields(account_id, id);
CREATE UNIQUE INDEX pos_item_fields_active_name_key ON pos_item_fields(business_id, name_key) WHERE archived_at IS NULL;
CREATE INDEX pos_item_fields_account_id_business_id_idx ON pos_item_fields(account_id, business_id);
ALTER TABLE pos_item_fields ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_item_fields FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_item_fields
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

CREATE TABLE pos_menu_item_field_values (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  item_id uuid NOT NULL,
  field_id uuid NOT NULL,
  value varchar(500) NOT NULL,
  CONSTRAINT pos_menu_item_field_values_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_menu_item_field_values_item_fkey FOREIGN KEY (account_id, item_id) REFERENCES pos_menu_items(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_menu_item_field_values_field_fkey FOREIGN KEY (account_id, field_id) REFERENCES pos_item_fields(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX pos_menu_item_field_values_item_id_field_id_key ON pos_menu_item_field_values(item_id, field_id);
CREATE INDEX pos_menu_item_field_values_account_id_idx ON pos_menu_item_field_values(account_id);
CREATE INDEX pos_menu_item_field_values_field_id_idx ON pos_menu_item_field_values(field_id);
ALTER TABLE pos_menu_item_field_values ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_menu_item_field_values FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_menu_item_field_values
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
