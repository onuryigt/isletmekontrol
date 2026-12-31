-- Sadakat programına ilk yükleme hediyesi ayarı, hediye koduna onu doğuran kart yüklemesi.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE loyalty_programs, mobile_gift_redemptions IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Sadakat tabloları kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE loyalty_programs ADD COLUMN first_load_gift_product_id UUID;
ALTER TABLE loyalty_programs ADD COLUMN first_load_min_amount INTEGER NOT NULL DEFAULT 0 CHECK (first_load_min_amount >= 0);
ALTER TABLE mobile_gift_redemptions ADD COLUMN load_id UUID;
CREATE UNIQUE INDEX mobile_gift_redemptions_load_id_key ON mobile_gift_redemptions(load_id);
