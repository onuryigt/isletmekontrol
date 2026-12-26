-- Seçim grubunun en az ve en çok seçimi ürün başına değiştirilebilir (docs/sozlesme/secenek-sinir-fiyat-boy.md).
-- Boş alan grubun kendi sınırıdır; bugünkü bağların hiçbiri değişmez. Kilit kısa beklenir, denetim var olan satırları okumaz (NOT VALID).
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_menu_item_option_groups IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Ürün seçim grupları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_menu_item_option_groups ADD COLUMN min_select integer, ADD COLUMN max_select integer;
ALTER TABLE pos_menu_item_option_groups ADD CONSTRAINT pos_menu_item_option_groups_limits_check
  CHECK (min_select BETWEEN 0 AND 50 AND max_select BETWEEN 1 AND 50 AND min_select <= max_select) NOT VALID;
