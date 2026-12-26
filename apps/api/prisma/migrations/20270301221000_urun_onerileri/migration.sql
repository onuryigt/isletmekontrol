-- QR menü ve kioskta ürünün yanında önerilen ürünler (ürün başına en çok 5). Yalnız ekler.
-- Kilitler kısa beklenir; alınamazsa bırakılıp yeniden denenir.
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
  RAISE EXCEPTION 'Ürün önerileri için gereken tablolar kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE pos_item_suggestions (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL,
  business_id uuid NOT NULL,
  item_id uuid NOT NULL,
  suggested_item_id uuid NOT NULL,
  sort_order integer NOT NULL,
  created_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT pos_item_suggestions_values_check CHECK (item_id <> suggested_item_id AND sort_order BETWEEN 0 AND 4),
  CONSTRAINT pos_item_suggestions_account_id_fkey FOREIGN KEY (account_id) REFERENCES accounts(id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_item_suggestions_account_id_business_id_fkey FOREIGN KEY (account_id, business_id) REFERENCES businesses(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_item_suggestions_account_id_item_id_fkey FOREIGN KEY (account_id, item_id) REFERENCES pos_menu_items(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT pos_item_suggestions_account_id_suggested_item_id_fkey FOREIGN KEY (account_id, suggested_item_id) REFERENCES pos_menu_items(account_id, id) ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX pos_item_suggestions_item_id_suggested_item_id_key ON pos_item_suggestions(item_id, suggested_item_id);
CREATE UNIQUE INDEX pos_item_suggestions_item_id_sort_order_key ON pos_item_suggestions(item_id, sort_order);
CREATE INDEX pos_item_suggestions_account_id_idx ON pos_item_suggestions(account_id);
CREATE INDEX pos_item_suggestions_business_id_idx ON pos_item_suggestions(business_id);
CREATE INDEX pos_item_suggestions_suggested_item_id_idx ON pos_item_suggestions(suggested_item_id);
ALTER TABLE pos_item_suggestions ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_item_suggestions FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_item_suggestions
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
