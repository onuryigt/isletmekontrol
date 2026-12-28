-- Hesabın bir kısmı ödenip kalanı "Ödenmez" kapanınca kalemin ödenmeyen kısmı fiş özetinde ikram,
-- kalem dökümünde indirimdi. Bu kısım artık kalemde de ikram olarak ayrı durur. Eski satırlar değişmez.
DO $$
DECLARE
  before text := current_setting('lock_timeout');
BEGIN
  PERFORM set_config('lock_timeout','150ms',true);
  FOR attempt IN 1..300 LOOP
    BEGIN
      LOCK TABLE sale_items IN ACCESS EXCLUSIVE MODE;
      PERFORM set_config('lock_timeout',before,true);
      RETURN;
    EXCEPTION WHEN lock_not_available OR deadlock_detected THEN
      PERFORM pg_sleep(0.1 + random() * 0.2);
    END;
  END LOOP;
  RAISE EXCEPTION 'Satış kalemi tablosu kilitlenemedi: uzun süren bir işlem ya da yedek var. Geçiş hiçbir şey değiştirmedi; yeniden deneyin.';
END $$;

ALTER TABLE "sale_items" ADD COLUMN "treat_part" INTEGER NOT NULL DEFAULT 0;
