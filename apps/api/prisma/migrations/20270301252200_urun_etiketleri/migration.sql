-- Ürün etiketleri: işletmenin tanımladığı çok dilli etiketler ve ürün bağları.
-- QR menü ayarındaki serbest `tag` metni ayrıdır ve değişmez.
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

CREATE TABLE pos_item_tags (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  business_id uuid NOT NULL,
  name varchar(40) NOT NULL,
  -- Türkçe küçük harfli ad: aynı etiket iki kez açılmaz.
  name_key varchar(60) NOT NULL,
  name_i18n jsonb,
  group_name varchar(40),
  group_i18n jsonb,
  -- Misafir menüsünde hızlı süzgeç düğmesi.
  quick boolean NOT NULL DEFAULT false,
  sort_order integer NOT NULL DEFAULT 0,
  archived_at timestamp(3),
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamp(3) NOT NULL,
  CONSTRAINT pos_item_tags_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_item_tags_business_fkey FOREIGN KEY (account_id, business_id) REFERENCES businesses(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX pos_item_tags_account_id_id_key ON pos_item_tags(account_id, id);
CREATE UNIQUE INDEX pos_item_tags_active_name_key ON pos_item_tags(business_id, name_key) WHERE archived_at IS NULL;
CREATE INDEX pos_item_tags_account_id_business_id_idx ON pos_item_tags(account_id, business_id);
ALTER TABLE pos_item_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_item_tags FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_item_tags
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());

CREATE TABLE pos_menu_item_tags (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  business_id uuid NOT NULL,
  item_id uuid NOT NULL,
  tag_id uuid NOT NULL,
  sort_order integer NOT NULL DEFAULT 0,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pos_menu_item_tags_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_menu_item_tags_business_fkey FOREIGN KEY (account_id, business_id) REFERENCES businesses(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_menu_item_tags_item_fkey FOREIGN KEY (account_id, item_id) REFERENCES pos_menu_items(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_menu_item_tags_tag_fkey FOREIGN KEY (account_id, tag_id) REFERENCES pos_item_tags(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX pos_menu_item_tags_item_id_tag_id_key ON pos_menu_item_tags(item_id, tag_id);
CREATE INDEX pos_menu_item_tags_account_id_business_id_idx ON pos_menu_item_tags(account_id, business_id);
CREATE INDEX pos_menu_item_tags_tag_id_idx ON pos_menu_item_tags(tag_id);
ALTER TABLE pos_menu_item_tags ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_menu_item_tags FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_menu_item_tags
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
