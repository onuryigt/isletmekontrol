-- Şubeye özel favori (docs/sozlesme/sube-urun-sirasi.md): satır yoksa ürünün işletmedeki seçimi geçer.
-- Kilitler kısa beklenir; alınamazsa eldekiler bırakılıp yeniden denenir, satış uzun süre beklemez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE accounts, branches, pos_menu_items IN SHARE ROW EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Menü tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

CREATE TABLE pos_branch_favorites (
  account_id uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
  branch_id uuid NOT NULL,
  item_id uuid NOT NULL,
  favorite boolean NOT NULL,
  updated_at timestamp(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (branch_id, item_id),
  FOREIGN KEY (account_id, branch_id) REFERENCES branches(account_id, id) ON DELETE CASCADE,
  FOREIGN KEY (account_id, item_id) REFERENCES pos_menu_items(account_id, id) ON DELETE CASCADE
);
CREATE INDEX pos_branch_favorites_item_id_idx ON pos_branch_favorites(item_id);
ALTER TABLE pos_branch_favorites ENABLE ROW LEVEL SECURITY;
ALTER TABLE pos_branch_favorites FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON pos_branch_favorites
  USING (account_id = app_current_account_id()) WITH CHECK (account_id = app_current_account_id());
