-- Kart grubuna yükleme bonusu oranı, kart hareketine bonusun ait olduğu yükleme.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE pos_gift_card_groups, pos_gift_card_entries IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Hediye kartı tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE pos_gift_card_groups ADD COLUMN load_bonus_bp INTEGER NOT NULL DEFAULT 0 CHECK (load_bonus_bp BETWEEN 0 AND 10000);
ALTER TABLE pos_gift_card_entries ADD COLUMN load_id UUID;
CREATE INDEX pos_gift_card_entries_load_id_idx ON pos_gift_card_entries(load_id);
