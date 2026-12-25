-- Misafir menüsünde gösterilen hazırlama süresi (dakika). Boşsa hiçbir şey yazılmaz.
-- Kilit kısa beklenir, denetim var olan satırları okumaz (NOT VALID).
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_menu_items IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Menü ürünleri kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_menu_items ADD COLUMN prep_minutes integer;
ALTER TABLE pos_menu_items ADD CONSTRAINT pos_menu_items_prep_check CHECK (prep_minutes BETWEEN 1 AND 600) NOT VALID;
