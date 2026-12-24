-- Kademeli stok grubu: grubun bağlı olduğu üst grup. Boş: en üstte. Yalnız ekler.
-- Kilit kısa beklenir; alınamazsa bırakılıp yeniden denenir.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE stock_categories IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Stok üst grubu için gereken tablo kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE stock_categories ADD COLUMN parent_id uuid;
ALTER TABLE stock_categories ADD CONSTRAINT stock_categories_parent_self_check CHECK (parent_id <> id);
-- Silme kategori başına yapılmaz (arşivlenir); hesap ve işletme silinince satırlar birlikte gider.
ALTER TABLE stock_categories ADD CONSTRAINT stock_categories_parent_fkey FOREIGN KEY (account_id, parent_id) REFERENCES stock_categories(account_id, id) ON DELETE NO ACTION ON UPDATE CASCADE;
CREATE INDEX stock_categories_account_id_parent_id_idx ON stock_categories(account_id, parent_id);
