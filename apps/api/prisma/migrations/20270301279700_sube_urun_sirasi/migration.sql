-- Şubeye özel ürün sırası (docs/sozlesme/sube-urun-sirasi.md): kategori başına ürün dizisi. Satır yoksa işletmenin sırası geçer.
-- Kilitler kısa beklenir; alınamazsa eldekiler bırakılıp yeniden denenir, satış uzun süre beklemez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, branches, pos_menu_categories IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Menü tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE pos_branch_item_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  category_id uuid REFERENCES pos_menu_categories(id) ON DELETE CASCADE,
  item_ids uuid[] NOT NULL CHECK (cardinality(item_ids) > 0),
  updated_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  -- Kategorisiz ürünler de tek satırdır.
  UNIQUE NULLS NOT DISTINCT (branch_id, category_id),
  FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE
);
CREATE INDEX pos_branch_item_orders_category_id_idx ON pos_branch_item_orders(category_id);
ALTER TABLE pos_branch_item_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_branch_item_orders FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_branch_item_orders
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
